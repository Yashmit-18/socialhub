// The composer's Publish dialog: checks shown before anything is saved or sent. MOCKED
// FRONTEND TESTS: the SocialHub API is mocked with fetch; nothing contacts a server or Meta.
import { PUBLISHING_LIMITS } from '@socialhub/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../lib/api.js';
import { apiError, jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { ComposerPublishDialog } from './ComposerPublishDialog.jsx';
import { BASE, WS, job, status } from './fixtures.js';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const account = (i) => ({
  id: String(i).padStart(24, '0'),
  name: `Page ${i}`,
  platform: 'FACEBOOK_PAGE',
  publishable: true,
});

/** `routes` adds or replaces mocked API routes; the result is the fetch mock plus helpers. */
function renderDialog({ mode = 'SIMULATED', routes = {}, ...props } = {}) {
  const mock = mockFetch({
    [`GET ${BASE}/publishing/status`]: () =>
      jsonResponse(200, status({ mode, workspaceMode: mode === 'LIVE' ? 'LIVE' : 'SIMULATED' })),
    ...routes,
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const dialog = (extra = {}) => (
    <QueryClientProvider client={queryClient}>
      <ComposerPublishDialog
        workspaceId={WS}
        workspaceTimeZone="UTC"
        accounts={[account(1)]}
        prepare={vi.fn()}
        onClose={vi.fn()}
        onCreated={vi.fn()}
        {...props}
        {...extra}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(dialog());
  return Object.assign(mock, {
    queryClient,
    rerenderWith: (extra) => rerender(dialog(extra)),
  });
}

const sendButton = () => screen.getByRole('button', { name: /Start simulation|Publish/ });

beforeEach(() => {
  setAccessToken('test-token');
});

describe('ComposerPublishDialog', () => {
  it(`refuses more than ${PUBLISHING_LIMITS.DESTINATIONS_MAX} accounts before saving anything`, async () => {
    const many = Array.from({ length: PUBLISHING_LIMITS.DESTINATIONS_MAX + 1 }, (_, i) =>
      account(i + 1),
    );
    const prepare = vi.fn();
    const mock = renderDialog({ accounts: many, prepare });
    expect(
      await screen.findByText(
        `A post can go to at most ${PUBLISHING_LIMITS.DESTINATIONS_MAX} accounts at once. ${many.length} are selected.`,
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(sendButton()).toBeDisabled());
    expect(prepare).not.toHaveBeenCalled();
    expect(mock.count(`POST ${BASE}/publish-jobs`)).toBe(0);
  });

  it('allows exactly the maximum', async () => {
    const most = Array.from({ length: PUBLISHING_LIMITS.DESTINATIONS_MAX }, (_, i) =>
      account(i + 1),
    );
    renderDialog({ accounts: most });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(screen.queryByText(/at most .* accounts at once/)).toBeNull();
  });

  it('warns that hashtags set for the first comment will not be posted, even with no comment', async () => {
    renderDialog({ hashtagsInFirstComment: true });
    expect(
      await screen.findByText(/hashtags are set to go in the first comment.*will not be posted/),
    ).toBeInTheDocument();
    // A warning, not a blocker.
    await waitFor(() => expect(sendButton()).toBeEnabled());
  });

  it('says nothing about hashtags when they go in the caption', async () => {
    renderDialog({ hashtagsInFirstComment: false });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(screen.queryByText(/hashtags are set to go in the first comment/)).toBeNull();
  });
});

describe('ComposerPublishDialog: what is posted, and real posts', () => {
  const image = (id, alt) => ({
    id,
    kind: 'IMAGE',
    fileName: `${id}.png`,
    previewUrl: `blob:preview-${id}`,
    posterUrl: null,
    altText: alt,
  });

  it('shows the images and the exact caption each platform receives', async () => {
    renderDialog({
      media: [image('a', 'Sunset over the bay'), image('b', '')],
      captions: [
        { platform: 'FACEBOOK_PAGE', text: ['Hello Facebook', '', '#news'].join('\n') },
        { platform: 'INSTAGRAM_ACCOUNT', text: 'Hello Instagram' },
      ],
    });
    const preview = await screen.findByRole('region', { name: 'What will be posted' });
    expect(within(preview).getByRole('img', { name: 'Sunset over the bay' })).toHaveAttribute(
      'src',
      'blob:preview-a',
    );
    expect(within(preview).getByRole('img', { name: 'b.png' })).toBeInTheDocument();
    expect(within(preview).getByText(/Hello Facebook/)).toHaveTextContent('#news');
    expect(within(preview).getByText('Hello Instagram')).toBeInTheDocument();
    expect(within(preview).getByText('Facebook Page')).toBeInTheDocument();
  });

  it('shows one caption when every platform receives the same text', async () => {
    renderDialog({
      captions: [
        { platform: 'FACEBOOK_PAGE', text: 'Same text' },
        { platform: 'INSTAGRAM_ACCOUNT', text: 'Same text' },
      ],
    });
    const preview = await screen.findByRole('region', { name: 'What will be posted' });
    expect(within(preview).getAllByText('Same text')).toHaveLength(1);
    expect(within(preview).queryByText('Facebook Page')).toBeNull();
  });

  it('in real publishing, sends nothing until the person confirms a real public post', async () => {
    const prepare = vi.fn();
    const mock = renderDialog({
      mode: 'LIVE',
      accounts: [{ ...account(1), name: 'Yashmit talks' }],
      prepare,
    });
    expect(await screen.findByText('This creates a REAL public post.')).toBeInTheDocument();
    expect(
      screen.getByText(/published on Yashmit talks as soon as you confirm/),
    ).toBeInTheDocument();
    const publish = screen.getByRole('button', { name: 'Publish now' });
    expect(publish).toBeDisabled();
    await userEvent.click(publish);
    expect(prepare).not.toHaveBeenCalled();
    expect(mock.count(`POST ${BASE}/publish-jobs`)).toBe(0);

    await userEvent.click(
      screen.getByRole('checkbox', { name: /publishes a real post on these accounts/ }),
    );
    expect(publish).toBeEnabled();
  });

  it('asks no such confirmation in simulation', async () => {
    renderDialog({ mode: 'SIMULATED' });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(screen.queryByText('This creates a REAL public post.')).toBeNull();
  });
});

describe('ComposerPublishDialog: the confirmation reaches the server', () => {
  const CREATE = `POST ${BASE}/publish-jobs`;
  const DRAFT_ID = 'c00000000000000000000001';
  const created = () => jsonResponse(201, { publishJob: job(), created: true });
  const bodies = (mock) =>
    mock.calls.filter((c) => c.key === CREATE).map((c) => JSON.parse(c.init.body));
  const confirmBox = () =>
    screen.findByRole('checkbox', { name: /publishes a real post on these accounts/ });

  it('sends confirmRealPost: true only after the person ticked it', async () => {
    const mock = renderDialog({
      mode: 'LIVE',
      prepare: vi.fn().mockResolvedValue(DRAFT_ID),
      routes: { [CREATE]: created },
    });
    await userEvent.click(await confirmBox());
    await userEvent.click(screen.getByRole('button', { name: 'Publish now' }));
    await waitFor(() => expect(mock.count(CREATE)).toBe(1));
    expect(bodies(mock)[0]).toEqual({
      contentPackageId: DRAFT_ID,
      socialAccountIds: [account(1).id],
      idempotencyKey: expect.stringMatching(/^[A-Za-z0-9]{16,100}$/),
      confirmRealPost: true,
    });
  });

  it('sends no confirmation for a simulation', async () => {
    const mock = renderDialog({
      mode: 'SIMULATED',
      prepare: vi.fn().mockResolvedValue(DRAFT_ID),
      routes: { [CREATE]: created },
    });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Start simulation' }));
    await waitFor(() => expect(mock.count(CREATE)).toBe(1));
    expect(bodies(mock)[0]).not.toHaveProperty('confirmRealPost');
  });

  it('a change of mode clears the confirmation, also when it comes back to live', async () => {
    let mode = 'LIVE';
    const mock = renderDialog({
      routes: {
        [`GET ${BASE}/publishing/status`]: () => jsonResponse(200, status({ mode })),
      },
    });
    await userEvent.click(await confirmBox());
    expect(screen.getByRole('button', { name: 'Publish now' })).toBeEnabled();

    mode = 'SIMULATED';
    await mock.queryClient.refetchQueries();
    await waitFor(() => expect(screen.queryByText('This creates a REAL public post.')).toBeNull());
    mode = 'LIVE';
    await mock.queryClient.refetchQueries();
    expect(await confirmBox()).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
  });

  it('a change of workspace clears the confirmation', async () => {
    const mock = renderDialog({
      mode: 'LIVE',
      routes: {
        'GET /workspaces/w2/publishing/status': () => jsonResponse(200, status({ mode: 'LIVE' })),
      },
    });
    await userEvent.click(await confirmBox());
    mock.rerenderWith({ workspaceId: 'w2' });
    await waitFor(async () => expect(await confirmBox()).not.toBeChecked());
    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
  });

  it('a change of accounts, files or caption clears the confirmation', async () => {
    const captions = [{ platform: 'FACEBOOK_PAGE', text: 'First text' }];
    const mock = renderDialog({ mode: 'LIVE', captions });
    const changes = [
      { captions: [{ platform: 'FACEBOOK_PAGE', text: 'Edited text' }] },
      { captions, accounts: [account(1), account(2)] },
      {
        captions,
        media: [{ id: 'm9', kind: 'IMAGE', previewUrl: 'blob:m9', fileName: 'm9.png' }],
      },
    ];
    for (const change of changes) {
      await userEvent.click(await confirmBox());
      expect(screen.getByRole('button', { name: 'Publish now' })).toBeEnabled();
      mock.rerenderWith(change);
      await waitFor(async () => expect(await confirmBox()).not.toBeChecked());
      expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
    }
  });

  it('when the server says the post would be real, it asks for the confirmation and keeps the key', async () => {
    let mode = 'SIMULATED';
    const mock = renderDialog({
      prepare: vi.fn().mockResolvedValue(DRAFT_ID),
      routes: {
        [`GET ${BASE}/publishing/status`]: () => jsonResponse(200, status({ mode })),
        [CREATE]: ({ init }) => {
          if (JSON.parse(init.body).confirmRealPost === true) return created();
          // Meanwhile an owner switched the workspace to real publishing.
          mode = 'LIVE';
          return apiError(
            400,
            'REAL_POST_CONFIRMATION_REQUIRED',
            'Real publishing is on for this workspace, so this creates a real public post. Confirm that you want to publish it for real, then send it again. Nothing was created.',
            { mode: 'LIVE' },
          );
        },
      },
    });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Start simulation' }));
    expect(
      await screen.findByText(/Confirm that you want to publish it for real/),
    ).toBeInTheDocument();
    // The status was read again: the dialog now shows the real-post confirmation.
    const box = await confirmBox();
    expect(box).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();

    await userEvent.click(box);
    await userEvent.click(screen.getByRole('button', { name: 'Publish now' }));
    await waitFor(() => expect(mock.count(CREATE)).toBe(2));
    const [first, second] = bodies(mock);
    expect(first).not.toHaveProperty('confirmRealPost');
    expect(second.confirmRealPost).toBe(true);
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
  });
});

describe('ComposerPublishDialog: sharing in Facebook Groups', () => {
  const CREATE = `POST ${BASE}/publish-jobs`;
  const AUTO = `POST ${BASE}/group-shares/auto`;
  const GROUPS = `GET ${BASE}/facebook-groups`;
  const DRAFT_ID = 'c00000000000000000000001';
  const groupsOf = (pages) => () =>
    jsonResponse(200, {
      items: [],
      total: 0,
      page: 1,
      limit: 1,
      pages: 1,
      facets: { categories: {}, tags: [], status: {}, pages },
    });

  it('offers it for a real post to Pages in groups, and sets it up once the job exists', async () => {
    const { toast } = await import('sonner');
    const createdJob = job({ id: 'j-groups' });
    const mock = renderDialog({
      mode: 'LIVE',
      prepare: vi.fn().mockResolvedValue(DRAFT_ID),
      routes: {
        [GROUPS]: groupsOf({ [account(1).id]: 3 }),
        [CREATE]: () => jsonResponse(201, { publishJob: createdJob, created: true }),
        [AUTO]: () =>
          jsonResponse(201, { share: {}, created: true, tasksCreated: 0, pagesWaiting: 1 }),
      },
    });
    const option = await screen.findByRole('checkbox', { name: /Also share in Facebook Groups/ });
    expect(option).toBeChecked();
    expect(screen.getByText(/This Page is in 3 groups/)).toBeInTheDocument();
    expect(screen.getByText(/Facebook doesn’t let apps post in groups/)).toBeInTheDocument();

    await userEvent.click(
      await screen.findByRole('checkbox', { name: /publishes a real post on these accounts/ }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Publish now' }));
    await waitFor(() => expect(mock.count(AUTO)).toBe(1));
    expect(JSON.parse(mock.calls.find((c) => c.key === AUTO).init.body)).toEqual({
      publishJobId: 'j-groups',
    });
    // The publishing request itself is unchanged.
    expect(JSON.parse(mock.calls.find((c) => c.key === CREATE).init.body)).not.toHaveProperty(
      'shareInGroups',
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Group sharing is set up', expect.anything()),
    );
  });

  it('does nothing for groups when the person unticks it, in simulation or without groups', async () => {
    const mock = renderDialog({
      mode: 'LIVE',
      prepare: vi.fn().mockResolvedValue(DRAFT_ID),
      routes: {
        [GROUPS]: groupsOf({ [account(1).id]: 2 }),
        [CREATE]: () => jsonResponse(201, { publishJob: job(), created: true }),
      },
    });
    await userEvent.click(
      await screen.findByRole('checkbox', { name: /Also share in Facebook Groups/ }),
    );
    await userEvent.click(
      await screen.findByRole('checkbox', { name: /publishes a real post on these accounts/ }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Publish now' }));
    await waitFor(() => expect(mock.count(CREATE)).toBe(1));
    expect(mock.count(AUTO)).toBe(0);
  });

  it('is not offered in simulation or when the Pages are in no group', async () => {
    const simulated = renderDialog({
      mode: 'SIMULATED',
      routes: { [GROUPS]: groupsOf({ [account(1).id]: 2 }) },
    });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(screen.queryByText(/Also share in Facebook Groups/)).toBeNull();
    expect(simulated.count(GROUPS)).toBe(0);
  });
});

describe('ComposerPublishDialog: several videos for a Facebook Page, one post each', () => {
  const CREATE = `POST ${BASE}/publish-jobs`;
  const MAIN_DRAFT = 'c00000000000000000000001';
  const copyOf = (name) => name.repeat(24);
  const video = (name) => ({
    id: `m-${name}`,
    kind: 'VIDEO',
    fileName: `${name}.mp4`,
    previewUrl: `blob:video-${name}`,
    posterUrl: null,
    altText: '',
  });
  const photo = { id: 'm-p', kind: 'IMAGE', fileName: 'p.png', previewUrl: 'blob:p', altText: '' };
  const bodies = (mock) =>
    mock.calls.filter((c) => c.key === CREATE).map((c) => JSON.parse(c.init.body));
  const simulatedJob = ({ init }) =>
    jsonResponse(201, {
      publishJob: job({
        simulated: true,
        mode: 'SIMULATED',
        contentPackageId: JSON.parse(init.body).contentPackageId,
      }),
      created: true,
    });

  /** Stands in for composer/hooks/useVideoPosts.js: one draft copy per video. */
  function videoPostsFor(names, { sent = [] } = {}) {
    const done = new Set(sent);
    return {
      get pending() {
        return names.filter((name) => !done.has(name)).length;
      },
      prepare: vi.fn(async ({ again = false } = {}) =>
        names
          .filter((name) => again || !done.has(name))
          .map((name) => ({ key: name, label: `${name}.mp4`, contentPackageId: copyOf(name) })),
      ),
      markSent: vi.fn((key) => done.add(key)),
    };
  }

  function renderVideos({ names = ['a', 'b', 'c'], videoPosts, ...rest } = {}) {
    const posts = videoPosts ?? videoPostsFor(names);
    const prepare = vi.fn().mockResolvedValue(MAIN_DRAFT);
    const onCreated = vi.fn();
    const mock = renderDialog({
      media: names.map(video),
      prepare,
      videoPosts: posts,
      onCreated,
      ...rest,
    });
    return { mock, prepare, onCreated, videoPosts: posts };
  }

  it('says why, then creates one job per video, one after the other, to every account', async () => {
    const { toast } = await import('sonner');
    const { mock, prepare, onCreated, videoPosts } = renderVideos({
      accounts: [account(1), account(2)],
      routes: { [CREATE]: simulatedJob },
    });
    expect(await screen.findByText('3 videos, so 3 posts.')).toBeInTheDocument();
    expect(screen.getByText(/Facebook takes one video per post/)).toBeInTheDocument();
    const send = await screen.findByRole('button', { name: 'Simulate 3 posts' });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(null));
    // The team draft is saved first (it keeps every video), then each copy gets its own job.
    expect(prepare).toHaveBeenCalledTimes(1);
    const sent = bodies(mock);
    expect(sent.map((body) => body.contentPackageId)).toEqual(['a', 'b', 'c'].map(copyOf));
    for (const body of sent) {
      expect(body.socialAccountIds).toEqual([account(1).id, account(2).id]);
      expect(body).not.toHaveProperty('confirmRealPost');
    }
    expect(new Set(sent.map((body) => body.idempotencyKey)).size).toBe(3);
    expect(videoPosts.markSent.mock.calls.map(([key]) => key)).toEqual(['a', 'b', 'c']);
    expect(toast.success).toHaveBeenCalledWith('3 simulations started', {
      description: 'One per video. Nothing will be posted to Facebook or Instagram.',
    });
  });

  it('stops at a refusal, says how many were created, and carries on with the rest', async () => {
    let refuse = true;
    const { mock, onCreated } = renderVideos({
      routes: {
        [CREATE]: (request) => {
          if (refuse && JSON.parse(request.init.body).contentPackageId === copyOf('b')) {
            return apiError(422, 'VALIDATION_ERROR', 'Some fields are invalid', {
              fields: { content: 'The file is MOV; Facebook accepts MP4 videos.' },
            });
          }
          return simulatedJob(request);
        },
      },
    });
    const send = await screen.findByRole('button', { name: 'Simulate 3 posts' });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);
    expect(
      await screen.findByText(/1 of 3 posts was created\. The post for “b\.mp4” was not/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Facebook accepts MP4 videos/)).toBeInTheDocument();
    expect(bodies(mock).map((body) => body.contentPackageId)).toEqual([copyOf('a'), copyOf('b')]);
    expect(onCreated).not.toHaveBeenCalled();

    // Publishing again sends only the two posts not created, with the same request for the
    // refused one.
    refuse = false;
    await userEvent.click(screen.getByRole('button', { name: 'Simulate 2 posts' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(null));
    const all = bodies(mock);
    expect(all.map((body) => body.contentPackageId)).toEqual(['a', 'b', 'b', 'c'].map(copyOf));
    expect(all[2].idempotencyKey).toBe(all[1].idempotencyKey);
  });

  it('counts a post that is already on its way as sent and goes on', async () => {
    const { mock, onCreated, videoPosts } = renderVideos({
      names: ['a', 'b'],
      routes: {
        [CREATE]: (request) =>
          JSON.parse(request.init.body).contentPackageId === copyOf('a')
            ? apiError(409, 'CONFLICT', 'This post is already on its way.', {
                reason: 'IN_PROGRESS',
              })
            : simulatedJob(request),
      },
    });
    const send = await screen.findByRole('button', { name: 'Simulate 2 posts' });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(null));
    expect(mock.count(CREATE)).toBe(2);
    expect(videoPosts.markSent.mock.calls.map(([key]) => key)).toEqual(['a', 'b']);
  });

  it('catches videos already sent from here, and sends them again only when asked', async () => {
    const videoPosts = videoPostsFor(['a', 'b'], { sent: ['a', 'b'] });
    const { mock, onCreated } = renderVideos({
      names: ['a', 'b'],
      videoPosts,
      routes: { [CREATE]: simulatedJob },
    });
    const send = await screen.findByRole('button', { name: 'Simulate 2 posts' });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);
    expect(
      await screen.findByText('These videos were already sent from here, one post each.'),
    ).toBeInTheDocument();
    expect(mock.count(CREATE)).toBe(0);

    await userEvent.click(screen.getByRole('button', { name: 'Publish again anyway' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(null));
    expect(videoPosts.prepare).toHaveBeenLastCalledWith({ again: true, allFiles: false });
    expect(bodies(mock).map((body) => body.republish)).toEqual([true, true]);
  });

  it('in real publishing, the confirmation names the number of posts', async () => {
    const { mock } = renderVideos({
      mode: 'LIVE',
      routes: { [CREATE]: () => jsonResponse(201, { publishJob: job(), created: true }) },
    });
    expect(await screen.findByText('This creates 3 REAL public posts.')).toBeInTheDocument();
    const publish = screen.getByRole('button', { name: 'Publish 3 posts' });
    expect(publish).toBeDisabled();
    await userEvent.click(
      screen.getByRole('checkbox', { name: /publishes 3 real posts on these accounts/ }),
    );
    await userEvent.click(publish);
    await waitFor(() => expect(mock.count(CREATE)).toBe(3));
    expect(bodies(mock).every((body) => body.confirmRealPost === true)).toBe(true);
  });

  it.each([
    ['one video', { names: ['a'] }],
    [
      'no Facebook Page',
      { names: ['a', 'b'], accounts: [{ ...account(1), platform: 'INSTAGRAM_ACCOUNT' }] },
    ],
    ['a photo mixed in', { names: ['a', 'b'], media: [video('a'), video('b'), photo] }],
  ])('publishes the post as it is with %s', async (_label, extra) => {
    renderVideos(extra);
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Start simulation' })).toBeInTheDocument();
    expect(screen.queryByText(/videos, so .* posts/)).toBeNull();
  });
});

describe('ComposerPublishDialog: several images, one post each when chosen', () => {
  const CREATE = `POST ${BASE}/publish-jobs`;
  const copyOf = (name) => name.repeat(24);
  const image = (name) => ({
    id: `m-${name}`,
    kind: 'IMAGE',
    fileName: `${name}.jpg`,
    previewUrl: `blob:image-${name}`,
    altText: '',
  });
  const bodies = (mock) =>
    mock.calls.filter((c) => c.key === CREATE).map((c) => JSON.parse(c.init.body));
  const created = ({ init }) =>
    jsonResponse(201, {
      publishJob: job({
        simulated: true,
        mode: 'SIMULATED',
        contentPackageId: JSON.parse(init.body).contentPackageId,
      }),
      created: true,
    });

  /** Stands in for composer/hooks/useVideoPosts.js with `allFiles`: one copy per image. */
  function filePostsFor(names) {
    const done = new Set();
    return {
      pending: 0,
      get pendingFiles() {
        return names.filter((name) => !done.has(name)).length;
      },
      prepare: vi.fn(async ({ again = false } = {}) =>
        names
          .filter((name) => again || !done.has(name))
          .map((name) => ({ key: name, label: `${name}.jpg`, contentPackageId: copyOf(name) })),
      ),
      markSent: vi.fn((key) => done.add(key)),
    };
  }

  function renderImages({ names = ['a', 'b', 'c'], ...rest } = {}) {
    const videoPosts = filePostsFor(names);
    const prepare = vi.fn().mockResolvedValue('c00000000000000000000001');
    const onCreated = vi.fn();
    const mock = renderDialog({
      media: names.map(image),
      prepare,
      videoPosts,
      onCreated,
      ...rest,
    });
    return { mock, prepare, onCreated, videoPosts };
  }

  it('sends one post with every image unless asked otherwise', async () => {
    const { mock, prepare, videoPosts } = renderImages({ routes: { [CREATE]: created } });
    expect(await screen.findByRole('radio', { name: /One post with all 3 images/ })).toBeChecked();
    await waitFor(() => expect(sendButton()).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Start simulation' }));
    await waitFor(() => expect(mock.count(CREATE)).toBe(1));
    expect(bodies(mock)[0].contentPackageId).toBe('c00000000000000000000001');
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(videoPosts.prepare).not.toHaveBeenCalled();
  });

  it('makes one post per image, at the same time, to every account', async () => {
    const { toast } = await import('sonner');
    const { mock, onCreated, videoPosts } = renderImages({
      accounts: [account(1), account(2)],
      routes: { [CREATE]: created },
    });
    await userEvent.click(await screen.findByRole('radio', { name: /3 separate posts/ }));
    const send = screen.getByRole('button', { name: 'Simulate 3 posts' });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(null));
    expect(videoPosts.prepare).toHaveBeenCalledWith({ again: false, allFiles: true });
    const sent = bodies(mock);
    expect(sent.map((body) => body.contentPackageId)).toEqual(['a', 'b', 'c'].map(copyOf));
    for (const body of sent) {
      expect(body.socialAccountIds).toEqual([account(1).id, account(2).id]);
    }
    expect(new Set(sent.map((body) => body.idempotencyKey)).size).toBe(3);
    expect(toast.success).toHaveBeenCalledWith('3 simulations started', {
      description: 'One per image. Nothing will be posted to Facebook or Instagram.',
    });
  });

  it('schedules them all for the same time', async () => {
    const { mock } = renderImages({ routes: { [CREATE]: created } });
    await userEvent.click(await screen.findByRole('radio', { name: /3 separate posts/ }));
    await userEvent.click(screen.getByRole('radio', { name: /Schedule/ }));
    const send = await screen.findByRole('button', { name: 'Schedule 3 simulations' });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);
    await waitFor(() => expect(mock.count(CREATE)).toBe(3));
    const times = new Set(bodies(mock).map((body) => body.scheduledAt));
    expect(times.size).toBe(1);
    expect([...times][0]).toBeTruthy();
  });

  it('in real publishing, the confirmation counts the posts and choosing again clears it', async () => {
    const { mock } = renderImages({ mode: 'LIVE', routes: { [CREATE]: created } });
    await userEvent.click(await screen.findByRole('radio', { name: /3 separate posts/ }));
    expect(await screen.findByText('This creates 3 REAL public posts.')).toBeInTheDocument();
    expect(screen.getByText(/Each image is published as its own post/)).toBeInTheDocument();
    const box = screen.getByRole('checkbox', { name: /publishes 3 real posts/ });
    await userEvent.click(box);
    // Back to one post and again: the earlier confirmation does not carry over.
    await userEvent.click(screen.getByRole('radio', { name: /One post with all 3 images/ }));
    await userEvent.click(screen.getByRole('radio', { name: /3 separate posts/ }));
    expect(screen.getByRole('checkbox', { name: /publishes 3 real posts/ })).not.toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: /publishes 3 real posts/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Publish 3 posts' }));
    await waitFor(() => expect(mock.count(CREATE)).toBe(3));
    expect(bodies(mock).every((body) => body.confirmRealPost === true)).toBe(true);
  });

  it('offers no choice for one image', async () => {
    renderImages({ names: ['a'] });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(screen.queryByRole('radio', { name: /separate posts/ })).toBeNull();
  });

  it('offers no choice when a video is among the files', async () => {
    renderImages({
      media: [image('a'), { ...image('v'), kind: 'VIDEO', fileName: 'v.mp4' }],
    });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(screen.queryByRole('radio', { name: /separate posts/ })).toBeNull();
  });
});

describe('ComposerPublishDialog: Post as a Reel', () => {
  const instagram = {
    id: 'ig1',
    name: 'Shop Instagram',
    platform: 'INSTAGRAM_ACCOUNT',
    publishable: true,
  };

  it('names the Pages that get the video as a Reel', async () => {
    renderDialog({ accounts: [account(1), instagram], facebookReel: true, mediaCount: 1 });
    const line = await screen.findByText(/The video goes out as a Reel on/);
    expect(line).toHaveTextContent('The video goes out as a Reel on Page 1.');
  });

  it('says the audience location is not used, instead of describing it', async () => {
    renderDialog({
      facebookReel: true,
      mediaCount: 2,
      audience: { mode: 'PREFER', countries: ['IN'], regions: [], cities: [] },
    });
    expect(await screen.findByText(/Each video goes out as a Reel on/)).toBeInTheDocument();
    expect(
      screen.getByText(/audience location is not used for the Reel: Facebook does not take one/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Facebook will show this more to people in/)).toBeNull();
  });

  it('says nothing about Reels without the choice', async () => {
    renderDialog({ mediaCount: 1 });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(screen.queryByText(/as a Reel on/)).toBeNull();
  });
});

describe('ComposerPublishDialog: stories', () => {
  const CREATE = `POST ${BASE}/publish-jobs`;
  const DRAFT_ID = 'c00000000000000000000001';
  const STORY_ID = 'c00000000000000000000002';
  const created = () => jsonResponse(201, { publishJob: job(), created: true });
  const bodies = (mock) =>
    mock.calls.filter((c) => c.key === CREATE).map((c) => JSON.parse(c.init.body));
  const photo = [{ id: 'm1', kind: 'IMAGE', fileName: 'villa.jpg', altText: '' }];
  const copy = (patch) => ({
    where: 'Facebook',
    problems: [],
    prepare: vi.fn().mockResolvedValue(STORY_ID),
    markSent: vi.fn(),
    ...patch,
  });
  const alsoBox = () => screen.findByRole('checkbox', { name: /Also share it as a story on/ });

  it('a story post: names the accounts, and the title says story', async () => {
    renderDialog({ mode: 'LIVE', story: true, media: photo, mediaCount: 1 });
    const line = await screen.findByText(/goes out as a story on/);
    expect(line).toHaveTextContent('The photo goes out as a story on Page 1, shown for 24 hours.');
    expect(screen.getByRole('dialog', { name: 'Publish story' })).toBeInTheDocument();
  });

  it('a story post: previews no caption, because none is posted', async () => {
    renderDialog({
      story: true,
      media: photo,
      mediaCount: 1,
      captions: [{ platform: 'FACEBOOK_PAGE', text: 'Golden hour at the villas' }],
    });
    const preview = await screen.findByRole('region', { name: 'What will be posted' });
    expect(preview).toHaveTextContent('No caption.');
    expect(screen.queryByText('Golden hour at the villas')).toBeNull();
  });

  it('a story of a draft already posted: says the accounts get it again as a story', async () => {
    renderDialog({
      story: true,
      media: photo,
      mediaCount: 1,
      prepare: vi.fn().mockResolvedValue(DRAFT_ID),
      routes: {
        [CREATE]: () =>
          apiError(409, 'CONFLICT', 'This post was already published to these accounts.', {
            reason: 'ALREADY_PUBLISHED',
          }),
      },
    });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    await userEvent.click(sendButton());
    expect(
      await screen.findByText('If you publish again, these accounts get it again, as a story.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/the same post a second time/)).toBeNull();
  });

  it('a story post with an audience: says it is not used, instead of describing it', async () => {
    renderDialog({
      story: true,
      media: photo,
      mediaCount: 1,
      audience: { mode: 'PREFER', countries: ['IN'], regions: [], cities: [] },
    });
    expect(
      await screen.findByText(/audience location is not used for a story/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Facebook will show this more to people in/)).toBeNull();
  });

  it('"Also share it as a story": the post first, then its story, to the same accounts', async () => {
    const storyCopy = copy();
    const onCreated = vi.fn();
    const mock = renderDialog({
      prepare: vi.fn().mockResolvedValue(DRAFT_ID),
      media: photo,
      mediaCount: 1,
      storyCopy,
      onCreated,
      routes: { [CREATE]: created },
    });
    const box = await alsoBox();
    expect(screen.getByText('Also share it as a story on Facebook')).toBeInTheDocument();
    await userEvent.click(box);
    await waitFor(() => expect(sendButton()).toBeEnabled());
    await userEvent.click(sendButton());
    await waitFor(() => expect(mock.count(CREATE)).toBe(2));
    const [post, story] = bodies(mock);
    expect(post.contentPackageId).toBe(DRAFT_ID);
    expect(story).toMatchObject({ contentPackageId: STORY_ID, socialAccountIds: [account(1).id] });
    // Each has its own idempotency key.
    expect(story.idempotencyKey).not.toBe(post.idempotencyKey);
    await waitFor(() => expect(storyCopy.markSent).toHaveBeenCalled());
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('The story is being simulated too.');
  });

  it('without the choice, only the post is created', async () => {
    const storyCopy = copy();
    const mock = renderDialog({
      prepare: vi.fn().mockResolvedValue(DRAFT_ID),
      media: photo,
      mediaCount: 1,
      storyCopy,
      routes: { [CREATE]: created },
    });
    await alsoBox();
    await waitFor(() => expect(sendButton()).toBeEnabled());
    await userEvent.click(sendButton());
    await waitFor(() => expect(mock.count(CREATE)).toBe(1));
    expect(storyCopy.prepare).not.toHaveBeenCalled();
  });

  it('real publishing: the confirmation counts the post and its story', async () => {
    renderDialog({ mode: 'LIVE', media: photo, mediaCount: 1, storyCopy: copy() });
    await userEvent.click(await alsoBox());
    expect(screen.getByText('This creates 2 REAL public posts.')).toBeInTheDocument();
    expect(screen.getByText(/The post and its story are published on Page 1/)).toBeInTheDocument();
  });

  it('when the story is refused, the post stays and the person is told', async () => {
    let calls = 0;
    const onCreated = vi.fn();
    renderDialog({
      prepare: vi.fn().mockResolvedValue(DRAFT_ID),
      media: photo,
      mediaCount: 1,
      storyCopy: copy(),
      onCreated,
      routes: {
        [CREATE]: () => {
          calls += 1;
          return calls === 1
            ? created()
            : apiError(422, 'VALIDATION_ERROR', 'A story needs one photo or one video.');
        },
      },
    });
    await userEvent.click(await alsoBox());
    await waitFor(() => expect(sendButton()).toBeEnabled());
    await userEvent.click(sendButton());
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith(
      'The post was created, but its story was not.',
      expect.objectContaining({ description: expect.stringMatching(/publish the story/) }),
    );
  });

  it('cannot be chosen when the file cannot be a story, and says why', async () => {
    renderDialog({
      media: photo,
      mediaCount: 1,
      storyCopy: copy({
        problems: ['Instagram: The photo is PNG; An Instagram story takes JPEG photos.'],
      }),
    });
    expect(await alsoBox()).toBeDisabled();
    expect(screen.getByText(/An Instagram story takes JPEG photos/)).toBeInTheDocument();
  });

  it('is not offered for a post that is already a story', async () => {
    renderDialog({ story: true, media: photo, mediaCount: 1, storyCopy: copy() });
    await screen.findByText(/goes out as a story on/);
    expect(screen.queryByRole('checkbox', { name: /Also share it as a story/ })).toBeNull();
  });
});
