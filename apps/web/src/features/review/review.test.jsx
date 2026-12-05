// Approval (review) of posts in the website: the composer for an editor who needs approval and
// for a reviewer, the home screen's review list, and the setting. MOCKED FRONTEND TESTS: the
// SocialHub API is a fetch mock; the API's own rules are tested in apps/api/test/approval.test.js.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { resumeLocalDrafts } from '../composer/services/localStore.js';
import { installObjectUrlMock } from '../composer/test/browserMocks.js';
import { setupComposerApi, workspace } from '../composer/test/fixtures.js';
import { renderComposer } from '../composer/test/renderComposer.jsx';
import { ApprovalSetting } from './ApprovalSetting.jsx';
import { ReviewQueue } from './ReviewQueue.jsx';

vi.mock('../composer/services/mediaInspector.js', () => ({
  INSPECTION_TIMEOUT_MS: 15000,
  inspectMediaFile: vi.fn(async () => ({ width: 1080, height: 1350, durationSec: null })),
}));
vi.mock('sonner', async (original) => ({
  ...(await original()),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.setConfig({ testTimeout: 30_000 });

const WS = '/workspaces/w1';
const PACKAGES = `${WS}/content-packages`;
const ID = 'a'.repeat(24);
const ACCOUNT = 'b'.repeat(24);
const accounts = () => [
  {
    id: ACCOUNT,
    platform: 'FACEBOOK_PAGE',
    name: 'Acme Store',
    connectionStatus: 'ACTIVE',
    publishingStatus: 'READY',
  },
];
const approvalWorkspace = (role) => workspace(role, { approvalRequired: true });
const savedDraft = (overrides = {}) => ({
  id: ID,
  status: 'DRAFT',
  version: 3,
  caption: 'Diwali offer',
  platformCaptions: {},
  hashtags: [],
  hashtagPlacement: 'CAPTION',
  keywords: [],
  firstComment: '',
  media: [],
  targetAccountIds: [ACCOUNT],
  updatedAt: new Date().toISOString(),
  review: null,
  ...overrides,
});
const pendingReview = {
  state: 'PENDING',
  note: 'Please check the price',
  requestedBy: { id: 'u2', name: 'Eddie Editor' },
  requestedAt: new Date().toISOString(),
  comment: '',
  reviewedBy: null,
  reviewedAt: null,
  version: 3,
};
const bodiesOf = (mock, key) =>
  mock.calls.filter((c) => c.key === key).map((c) => JSON.parse(c.init.body ?? '{}'));

let objectUrls;
beforeEach(() => {
  setAccessToken(null);
  resumeLocalDrafts('u1');
  objectUrls = installObjectUrlMock();
  vi.stubEnv('VITE_COMPOSER_SERVER_DRAFTS', 'true');
  vi.clearAllMocks();
});
afterEach(() => {
  objectUrls.restore();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('an editor whose posts are reviewed', () => {
  it('sends the post for review instead of publishing it, with a note', async () => {
    let saved = null;
    const mock = setupComposerApi({
      accounts: accounts(),
      routes: {
        'GET /workspaces': () => jsonResponse(200, { items: [approvalWorkspace('EDITOR')] }),
        [`GET ${PACKAGES}`]: () => jsonResponse(200, { items: [], nextCursor: null }),
        [`POST ${PACKAGES}`]: ({ init }) => {
          saved = JSON.parse(init.body);
          return jsonResponse(201, { contentPackage: savedDraft({ ...saved, version: 1 }) });
        },
        [`POST ${PACKAGES}/${ID}/review`]: ({ init }) =>
          jsonResponse(200, {
            contentPackage: savedDraft({
              review: { ...pendingReview, note: JSON.parse(init.body).note },
            }),
          }),
      },
    });
    renderComposer();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Acme Store/ }));
    await userEvent.type(screen.getByRole('textbox', { name: /^caption/i }), 'Diwali offer');

    expect(screen.getByText('Your posts are reviewed.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^publish$/i })).toBeNull();
    const send = screen.getByRole('button', { name: 'Send for review' });
    expect(send).toHaveAccessibleDescription('An owner or admin reviews and publishes it');
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);

    const dialog = await screen.findByRole('dialog', { name: 'Send for review' });
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: /Note for the reviewer/ }),
      'Goes out Friday',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send for review' }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Sent for review', expect.anything()),
    );
    // Saved first, so the reviewer sees exactly what is on screen.
    const order = mock.calls.map((c) => c.key).filter((k) => k.startsWith('POST /workspaces'));
    expect(order).toEqual([`POST ${PACKAGES}`, `POST ${PACKAGES}/${ID}/review`]);
    expect(saved).toMatchObject({ caption: 'Diwali offer' });
    expect(bodiesOf(mock, `POST ${PACKAGES}/${ID}/review`)).toEqual([{ note: 'Goes out Friday' }]);
    expect(mock.calls.some((c) => c.key.includes('publish-jobs'))).toBe(false);

    // The banner shows the review, and the button cannot send it twice.
    expect(await screen.findByText('Waiting for review.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send for review' })).toBeDisabled();
  });
});

describe('a reviewer opening a draft in review', () => {
  function setup(review = pendingReview) {
    return setupComposerApi({
      role: 'OWNER',
      accounts: accounts(),
      routes: {
        'GET /workspaces': () => jsonResponse(200, { items: [approvalWorkspace('OWNER')] }),
        [`GET ${WS}/publishing/status`]: () =>
          jsonResponse(200, {
            mode: 'SIMULATED',
            canPublish: true,
            queue: { status: 'READY' },
            worker: { status: 'RUNNING' },
            storage: { publicUrls: false },
          }),
        [`GET ${PACKAGES}`]: () => jsonResponse(200, { items: [], nextCursor: null }),
        [`GET ${PACKAGES}/${ID}`]: () =>
          jsonResponse(200, { contentPackage: savedDraft({ review }) }),
        [`POST ${PACKAGES}/${ID}/review/decision`]: ({ init }) => {
          const body = JSON.parse(init.body);
          return jsonResponse(200, {
            contentPackage: savedDraft({
              review: {
                ...review,
                state: body.decision === 'APPROVE' ? 'APPROVED' : 'CHANGES_REQUESTED',
                comment: body.comment,
                reviewedBy: { id: 'u1', name: 'Ada Lovelace' },
                reviewedAt: new Date().toISOString(),
              },
            }),
          });
        },
      },
    });
  }

  it('sees the note and approves the version it read', async () => {
    const mock = setup();
    renderComposer(`/w/acme/compose?draft=${ID}`);
    const banner = await screen.findByRole('region', { name: 'Review' });
    expect(banner).toHaveTextContent('Waiting for review.');
    expect(banner).toHaveTextContent('Eddie Editor sent it');
    expect(banner).toHaveTextContent('“Please check the price”');
    // Reviewers keep their normal Publish button.
    expect(screen.getByRole('button', { name: /^publish$/i })).toBeInTheDocument();

    await userEvent.click(within(banner).getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(bodiesOf(mock, `POST ${PACKAGES}/${ID}/review/decision`)).toEqual([
        { decision: 'APPROVE', comment: '', version: 3 },
      ]),
    );
    expect(await screen.findByText('Approved.')).toBeInTheDocument();
  });

  it('asks for changes only with a comment', async () => {
    const mock = setup();
    renderComposer(`/w/acme/compose?draft=${ID}`);
    const banner = await screen.findByRole('region', { name: 'Review' });
    await userEvent.click(within(banner).getByRole('button', { name: 'Ask for changes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ask for changes' });
    const back = within(dialog).getByRole('button', { name: 'Send back' });
    expect(back).toBeDisabled();
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'What should change' }),
      'Price should be 499',
    );
    await userEvent.click(back);
    await waitFor(() =>
      expect(bodiesOf(mock, `POST ${PACKAGES}/${ID}/review/decision`)).toEqual([
        { decision: 'REQUEST_CHANGES', comment: 'Price should be 499', version: 3 },
      ]),
    );
    expect(await screen.findByText('Changes asked for.')).toBeInTheDocument();
  });
});

function renderWithWorkspace(ui, ws) {
  setAccessToken('test-token');
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <WorkspaceProvider workspace={ws}>{ui}</WorkspaceProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('the home screen review list', () => {
  const queue = (items) => ({ items, nextCursor: null });

  it('shows reviewers the drafts waiting for them, with a link to each', async () => {
    mockFetch({
      [`GET ${PACKAGES}`]: ({ url }) =>
        jsonResponse(
          200,
          queue(
            url.searchParams.get('review') === 'PENDING'
              ? [savedDraft({ review: pendingReview })]
              : [],
          ),
        ),
    });
    renderWithWorkspace(<ReviewQueue userId="u1" />, approvalWorkspace('OWNER'));
    expect(await screen.findByText('1 post is waiting for your review')).toBeInTheDocument();
    const row = screen.getByTestId(`review-${ID}`);
    expect(row).toHaveTextContent('Diwali offer');
    expect(row).toHaveTextContent('From Eddie Editor');
    expect(within(row).getByRole('link', { name: /Review/ })).toHaveAttribute(
      'href',
      `/w/acme/compose?draft=${ID}`,
    );
  });

  it('shows editors only their own drafts sent back, and asks no review queue', async () => {
    const back = (id, by) =>
      savedDraft({
        id,
        review: {
          ...pendingReview,
          state: 'CHANGES_REQUESTED',
          requestedBy: { id: by, name: 'x' },
          comment: 'Fix the price',
          reviewedBy: { id: 'u9', name: 'Olivia Owner' },
        },
      });
    const mock = mockFetch({
      [`GET ${PACKAGES}`]: () =>
        jsonResponse(200, queue([back('d'.repeat(24), 'u1'), back('e'.repeat(24), 'u7')])),
    });
    renderWithWorkspace(<ReviewQueue userId="u1" />, approvalWorkspace('EDITOR'));
    const row = await screen.findByTestId(`review-${'d'.repeat(24)}`);
    expect(row).toHaveTextContent('Olivia Owner: “Fix the price”');
    expect(screen.queryByTestId(`review-${'e'.repeat(24)}`)).toBeNull();
    expect(mock.calls.every((c) => c.url.searchParams.get('review') === 'CHANGES_REQUESTED')).toBe(
      true,
    );
  });

  it('shows nothing when there is nothing to review', async () => {
    const mock = mockFetch({ [`GET ${PACKAGES}`]: () => jsonResponse(200, queue([])) });
    const { container } = renderWithWorkspace(<ReviewQueue userId="u1" />, workspace('OWNER'));
    await waitFor(() => expect(mock.calls.length).toBe(2));
    expect(container).toBeEmptyDOMElement();
  });
});

describe('the approval setting', () => {
  it('lets owners switch it on', async () => {
    const mock = mockFetch({
      'PATCH /workspaces/w1': () =>
        jsonResponse(200, { workspace: { ...workspace('OWNER'), approvalRequired: true } }),
    });
    renderWithWorkspace(<ApprovalSetting />, workspace('OWNER'));
    const box = screen.getByRole('checkbox', { name: /Editors need approval before posting/ });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await waitFor(() =>
      expect(bodiesOf(mock, 'PATCH /workspaces/w1')).toEqual([{ approvalRequired: true }]),
    );
    expect(toast.success).toHaveBeenCalledWith('Editors now send their posts for review');
  });

  it('shows editors whether it is on, without letting them change it', () => {
    renderWithWorkspace(<ApprovalSetting />, approvalWorkspace('EDITOR'));
    const box = screen.getByRole('checkbox', { name: /Editors need approval before posting/ });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(screen.getByText('Only owners and admins can change this.')).toBeInTheDocument();
  });
});
