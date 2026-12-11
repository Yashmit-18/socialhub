// "Plan my week" on the Posts page, with the API mocked by fetch: no server, no AI provider and
// nothing reaches Meta.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { WorkspaceProvider } from '../../context/WorkspaceContext.jsx';
import { setAccessToken } from '../../lib/api.js';
import { jsonResponse, mockFetch } from '../../test/fetchMock.js';
import { BASE, workspace } from './fixtures.js';
import { PlanWeekButton } from './PlanWeekDialog.jsx';
import { parseHashtags } from './planWeek.js';
import { posterFile } from './poster.js';

vi.setConfig({ testTimeout: 30_000 });
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
// Uploads (switched on in one test only) and the drawing: jsdom has no canvas or storage.
const uploads = vi.hoisted(() => ({ count: 0 }));
vi.mock('../composer/services/composerApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createMediaUpload: vi.fn(async () => {
    uploads.count += 1;
    return { media: { id: `${'d'.repeat(23)}${uploads.count}` }, upload: {} };
  }),
  uploadFileToStorage: vi.fn(async () => undefined),
  completeMediaUpload: vi.fn(async (_ws, id) => ({
    media: {
      id,
      kind: 'IMAGE',
      status: 'READY',
      fileName: 'drawn.jpg',
      url: `https://cdn.example.test/${id}.jpg`,
    },
  })),
}));
vi.mock('./poster.js', async (importOriginal) => ({
  ...(await importOriginal()),
  posterFile: vi.fn(async () => new File(['x'], 'ai-poster.jpg', { type: 'image/jpeg' })),
}));

const PAGE = '1'.repeat(24);
const EVERY_DAY = Array.from({ length: 7 }, (_, weekday) => ({ weekday, time: '10:00' }));
const status = {
  mode: 'LIVE',
  enabled: true,
  simulated: false,
  providers: [
    {
      provider: 'GEMINI',
      slug: 'gemini',
      configured: true,
      enabled: true,
      defaultModel: 'gemini-3.6-flash',
    },
  ],
  images: { available: true, provider: 'CLOUDFLARE', free: true, aspectRatios: ['1:1'] },
};
const media = (n) => ({
  id: String(n).repeat(24),
  kind: 'IMAGE',
  status: 'READY',
  fileName: `ai-${n}.jpg`,
  url: `https://cdn.example.test/ai-${n}.jpg`,
});

beforeEach(() => {
  setAccessToken('test-token');
  vi.stubEnv('VITE_COMPOSER_SERVER_DRAFTS', 'true');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderButton({
  simulatedMode = true,
  postingSlots = EVERY_DAY,
  routes = {},
  weeklyThemes = [],
  role = 'OWNER',
  approvalRequired = false,
  whatsapp,
} = {}) {
  let images = 0;
  let drafts = 0;
  let jobs = 0;
  const mock = mockFetch({
    [`GET ${BASE}/ai/status`]: () => jsonResponse(200, status),
    [`GET ${BASE}/social-accounts`]: () =>
      jsonResponse(200, {
        items: [
          {
            id: PAGE,
            name: 'Acme Bakery',
            platform: 'FACEBOOK_PAGE',
            connectionStatus: 'ACTIVE',
            publishingStatus: 'READY',
            health: { readiness: 'READY', readinessReasons: [], needsAttention: false },
          },
        ],
      }),
    [`GET ${BASE}/publish-jobs/calendar`]: () => jsonResponse(200, { entries: [] }),
    [`POST ${BASE}/ai/assist/week`]: ({ init }) => {
      const body = JSON.parse(init.body);
      return jsonResponse(200, {
        posts: body.times.map((_, time) => ({
          time,
          title: `Idea ${time + 1}`,
          caption: `Caption ${time + 1}`,
          hashtags: ['bakery'],
          imagePrompt: `Bread picture ${time + 1}`,
          needsDetails: false,
        })),
        usedRecentPosts: 0,
        provider: 'GEMINI',
        model: 'gemini-3.6-flash',
        simulated: false,
      });
    },
    [`POST ${BASE}/ai/assist/image`]: () => {
      images += 1;
      return jsonResponse(201, { media: media(images), provider: 'CLOUDFLARE', simulated: false });
    },
    [`POST ${BASE}/content-packages`]: () => {
      drafts += 1;
      return jsonResponse(201, { contentPackage: { id: `p${drafts}` } });
    },
    [`POST ${BASE}/publish-jobs`]: () => {
      jobs += 1;
      return jsonResponse(201, { publishJob: { id: `j${jobs}` }, created: true });
    },
    ...routes,
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <WorkspaceProvider
          workspace={{
            ...workspace(role),
            postingSlots,
            weeklyThemes,
            approvalRequired,
            whatsapp,
          }}
        >
          <PlanWeekButton simulatedMode={simulatedMode} />
        </WorkspaceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return mock;
}

const bodies = (mock, key) =>
  mock.calls.filter((c) => c.key === key).map((c) => JSON.parse(c.init.body));

describe('Plan my week', () => {
  it('writes posts for free posting times, makes pictures, and schedules what the person kept', async () => {
    const user = userEvent.setup();
    const mock = renderButton();
    await user.click(await screen.findByRole('button', { name: 'Plan my week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan my week with AI' });
    const howMany = await within(dialog).findByLabelText(/How many posts\?/);
    await user.selectOptions(howMany, '2');
    await user.type(within(dialog).getByLabelText(/What's happening this week\?/), 'New cakes');
    await user.click(within(dialog).getByRole('button', { name: /Write 2 posts/ }));

    const list = await within(dialog).findByRole('list', { name: 'Planned posts' });
    const [week] = bodies(mock, `POST ${BASE}/ai/assist/week`);
    expect(week).toMatchObject({
      notes: 'New cakes',
      goal: 'REACH',
      pageName: 'Acme Bakery',
      avoidRecent: true,
    });
    expect(week.times).toHaveLength(2);
    expect(week.times[0]).toMatch(/^[A-Z][a-z]+day \d{1,2} [A-Z][a-z]+, 10:00$/);

    // Pictures are made one after the other, from each post's picture description.
    await waitFor(() => expect(within(list).getAllByRole('img')).toHaveLength(2));
    expect(bodies(mock, `POST ${BASE}/ai/assist/image`).map((b) => b.description)).toEqual([
      'Bread picture 1',
      'Bread picture 2',
    ]);
    // Already detailed: not written out again by AI.
    expect(bodies(mock, `POST ${BASE}/ai/assist/image`).map((b) => b.enhance)).toEqual([
      false,
      false,
    ]);

    const second = within(list).getAllByRole('listitem')[1];
    const caption = within(second).getByRole('textbox', { name: /Caption for/ });
    await user.clear(caption);
    await user.type(caption, 'My own words');
    await user.click(within(list).getAllByRole('checkbox', { name: /Include/ })[0]);

    await user.click(within(dialog).getByRole('button', { name: 'Schedule 1 post' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [draft] = bodies(mock, `POST ${BASE}/content-packages`);
    expect(draft).toEqual({
      caption: 'My own words',
      hashtags: ['bakery'],
      media: [{ mediaId: media(2).id, altText: 'Bread picture 2' }],
      targetAccountIds: [PAGE],
    });
    const [job] = bodies(mock, `POST ${BASE}/publish-jobs`);
    expect(job).toMatchObject({ contentPackageId: 'p1', socialAccountIds: [PAGE] });
    expect(new Date(job.scheduledAt).getUTCHours()).toBe(10);
    // A simulated workspace sends no real-post confirmation.
    expect(job.confirmRealPost).toBeUndefined();
  });

  it('puts each post’s text on its picture, and draws changed text on the same picture', async () => {
    vi.stubEnv('VITE_COMPOSER_MEDIA_UPLOAD', 'true');
    const user = userEvent.setup();
    const planned = (time, caption, poster) => ({
      time,
      title: `Idea ${time + 1}`,
      caption,
      hashtags: [],
      imagePrompt: `Bread picture ${time + 1}`,
      needsDetails: false,
      poster,
    });
    const mock = renderButton({
      routes: {
        [`POST ${BASE}/ai/assist/week`]: () =>
          jsonResponse(200, {
            posts: [
              planned(0, 'Fresh bread is here. Come early!', {
                headline: 'Fresh Bread Daily',
                subline: '',
                badge: 'NEW',
                cta: 'Order now',
              }),
              planned(1, 'Our cakes are the best in town. Try one!', null),
            ],
            usedRecentPosts: 0,
            provider: 'GEMINI',
            model: 'gemini-3.6-flash',
            simulated: false,
          }),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Plan my week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan my week with AI' });
    await user.selectOptions(await within(dialog).findByLabelText(/How many posts\?/), '2');
    expect(
      within(dialog).getByRole('checkbox', { name: /Put text on the pictures/ }),
    ).toBeChecked();
    await user.selectOptions(within(dialog).getByLabelText('Look of the text'), 'panel');
    await user.click(within(dialog).getByRole('button', { name: /Write 2 posts/ }));

    const list = await within(dialog).findByRole('list', { name: 'Planned posts' });
    await waitFor(() => expect(within(list).getAllByRole('img')).toHaveLength(2));
    // Advert pictures with room for the text.
    expect(
      bodies(mock, `POST ${BASE}/ai/assist/image`).map((b) => [b.poster, b.posterStyle]),
    ).toEqual([
      [true, 'panel'],
      [true, 'panel'],
    ]);
    expect(posterFile.mock.calls[0][1].details).toEqual({ registration: '', contact: '' });
    expect(
      posterFile.mock.calls.map(([source, options]) => [
        source,
        options.text.headline,
        options.style,
      ]),
    ).toEqual([
      ['https://cdn.example.test/ai-1.jpg', 'Fresh Bread Daily', 'panel'],
      // No text from AI for this one: the caption's first sentence.
      ['https://cdn.example.test/ai-2.jpg', 'Our cakes are the best in town', 'panel'],
    ]);
    const [first] = within(list).getAllByRole('listitem');
    expect(within(first).getByRole('img')).toHaveAttribute(
      'src',
      `https://cdn.example.test/${'d'.repeat(23)}1.jpg`,
    );

    // Changed words are drawn on the same AI picture: no new picture is made.
    await user.click(within(first).getByText(/Text on the picture: Fresh Bread Daily/));
    const headline = within(first).getByLabelText('Headline for Idea 1');
    await user.clear(headline);
    await user.type(headline, 'Hot Bread Daily');
    await user.click(within(first).getByRole('button', { name: 'Put this text on the picture' }));
    await waitFor(() => expect(posterFile).toHaveBeenCalledTimes(3));
    expect(posterFile.mock.calls[2][0]).toBe('https://cdn.example.test/ai-1.jpg');
    expect(posterFile.mock.calls[2][1].text.headline).toBe('Hot Bread Daily');
    expect(bodies(mock, `POST ${BASE}/ai/assist/image`)).toHaveLength(2);
    await waitFor(() =>
      expect(
        within(first).queryByRole('button', { name: 'Put this text on the picture' }),
      ).toBeNull(),
    );

    await user.click(within(dialog).getByRole('button', { name: 'Schedule 2 posts' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    // People who cannot see the picture are told its text.
    expect(bodies(mock, `POST ${BASE}/content-packages`).map((d) => d.media[0].altText)).toEqual([
      'Bread picture 1 Text on the picture: NEW · Hot Bread Daily · Order now',
      'Bread picture 2 Text on the picture: Our cakes are the best in town',
    ]);
  });

  it('needs the real-post confirmation in a live workspace', async () => {
    const user = userEvent.setup();
    const mock = renderButton({ simulatedMode: false });
    await user.click(await screen.findByRole('button', { name: 'Plan my week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan my week with AI' });
    await user.selectOptions(await within(dialog).findByLabelText(/How many posts\?/), '1');
    await user.click(within(dialog).getByRole('checkbox', { name: /Create a picture/ }));
    await user.click(within(dialog).getByRole('button', { name: /Write 1 posts/ }));
    await within(dialog).findByRole('list', { name: 'Planned posts' });
    const schedule = within(dialog).getByRole('button', { name: 'Schedule 1 post' });
    expect(schedule).toBeDisabled();
    expect(within(dialog).getByText('This creates a REAL public post.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: /I understand/ }));
    await user.click(schedule);
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [job] = bodies(mock, `POST ${BASE}/publish-jobs`);
    expect(job.confirmRealPost).toBe(true);
    expect(bodies(mock, `POST ${BASE}/ai/assist/image`)).toHaveLength(0);
    expect(bodies(mock, `POST ${BASE}/content-packages`)[0].media).toEqual([]);
  });

  it('asks for posting times first', async () => {
    const user = userEvent.setup();
    renderButton({ postingSlots: [] });
    await user.click(await screen.findByRole('button', { name: 'Plan my week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan my week with AI' });
    expect(within(dialog).getByRole('link', { name: 'Set posting times' })).toHaveAttribute(
      'href',
      '/w/acme/schedule',
    );
    expect(within(dialog).getByRole('button', { name: /Write/ })).toBeDisabled();
  });
});

describe('repeated posts in Plan my week', () => {
  it('warns about a caption close to a recent post', async () => {
    const user = userEvent.setup();
    const mock = renderButton({
      routes: {
        [`POST ${BASE}/publish-jobs/similar`]: ({ init }) => {
          const { captions } = JSON.parse(init.body);
          return jsonResponse(200, {
            results: captions.map((_, i) => ({
              matches:
                i === 0
                  ? [
                      {
                        jobId: 'j0',
                        accountName: 'Acme Bakery',
                        at: '2026-12-03T10:00:00.000Z',
                        preview: 'Caption 1',
                        similarity: 1,
                      },
                    ]
                  : [],
            })),
          });
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Plan my week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan my week with AI' });
    await user.selectOptions(await within(dialog).findByLabelText(/How many posts\?/), '2');
    await user.click(within(dialog).getByRole('checkbox', { name: /Create a picture/ }));
    await user.click(within(dialog).getByRole('button', { name: /Write 2 posts/ }));
    expect(
      await within(dialog).findByText(/Very close to a post on Acme Bakery on 3 Dec\./),
    ).toBeInTheDocument();
    const [ask] = mock.calls
      .filter((c) => c.key === `POST ${BASE}/publish-jobs/similar`)
      .map((c) => JSON.parse(c.init.body));
    expect(ask).toEqual({ captions: ['Caption 1', 'Caption 2'], socialAccountIds: [PAGE] });
    expect(within(dialog).getAllByText(/Facebook shows repeated posts/)).toHaveLength(1);
  });
});

describe('weekly themes in Plan my week', () => {
  it('shows each time’s theme and sends it to the AI', async () => {
    const user = userEvent.setup();
    const themes = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      theme: `Theme ${weekday}`,
    }));
    const mock = renderButton({ weeklyThemes: themes });
    await user.click(await screen.findByRole('button', { name: 'Plan my week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan my week with AI' });
    await user.selectOptions(await within(dialog).findByLabelText(/How many posts\?/), '2');
    const times = within(dialog).getByRole('list', { name: 'Posting times' });
    expect(within(times).getAllByRole('listitem')[0]).toHaveTextContent(/· Theme \d/);
    expect(within(dialog).getByRole('link', { name: 'Change weekly themes' })).toHaveAttribute(
      'href',
      '/w/acme/schedule',
    );
    await user.click(within(dialog).getByRole('checkbox', { name: /Create a picture/ }));
    await user.click(within(dialog).getByRole('button', { name: /Write 2 posts/ }));
    await within(dialog).findByRole('list', { name: 'Planned posts' });
    const [week] = mock.calls
      .filter((c) => c.key === `POST ${BASE}/ai/assist/week`)
      .map((c) => JSON.parse(c.init.body));
    expect(week.themes).toHaveLength(2);
    expect(week.themes.every((t) => /^Theme \d$/.test(t))).toBe(true);
  });
});

describe('Plan my week for editors and with hashtag sets', () => {
  it('editors who need approval send the posts for review instead of scheduling them', async () => {
    const user = userEvent.setup();
    const reviews = [];
    const mock = renderButton({
      role: 'EDITOR',
      approvalRequired: true,
      simulatedMode: false,
      routes: {
        [`POST ${BASE}/content-packages/p1/review`]: ({ init }) => {
          reviews.push(JSON.parse(init.body));
          return jsonResponse(200, { contentPackage: { id: 'p1' } });
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Plan my week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan my week with AI' });
    await user.selectOptions(await within(dialog).findByLabelText(/How many posts\?/), '1');
    await user.click(within(dialog).getByRole('checkbox', { name: /Create a picture/ }));
    await user.click(within(dialog).getByRole('button', { name: /Write 1 posts/ }));
    await within(dialog).findByRole('list', { name: 'Planned posts' });
    // No real-post confirmation: nothing is published by an editor.
    expect(within(dialog).queryByText(/REAL public post/)).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Send 1 post for review' }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('1 post sent for review', expect.anything()),
    );
    expect(reviews[0].note).toMatch(
      /^Planned with Plan my week for [A-Z][a-z]+day \d{1,2} [A-Z][a-z]+, 10:00\.$/,
    );
    expect(mock.count(`POST ${BASE}/publish-jobs`)).toBe(0);
  });

  it('adds a chosen hashtag set to every post', async () => {
    const user = userEvent.setup();
    const mock = renderButton({
      routes: {
        [`GET ${BASE}/hashtag-sets`]: () =>
          jsonResponse(200, {
            items: [{ id: 's1', name: 'Pune bakery', hashtags: ['pune', 'Bakery'], canEdit: true }],
          }),
        [`POST ${BASE}/hashtag-sets/s1/use`]: () => jsonResponse(200, { useCount: 1 }),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Plan my week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan my week with AI' });
    await user.selectOptions(await within(dialog).findByLabelText(/How many posts\?/), '1');
    await user.selectOptions(
      await within(dialog).findByLabelText('Add a hashtag set to every post'),
      's1',
    );
    await user.click(within(dialog).getByRole('checkbox', { name: /Create a picture/ }));
    await user.click(within(dialog).getByRole('button', { name: /Write 1 posts/ }));
    await within(dialog).findByRole('list', { name: 'Planned posts' });
    // "bakery" from the AI and "Bakery" from the set count once.
    expect(within(dialog).getByLabelText('Hashtags')).toHaveValue('#bakery #pune');
    await waitFor(() => expect(mock.count(`POST ${BASE}/hashtag-sets/s1/use`)).toBe(1));
  });
});

describe('WhatsApp link in Plan my week', () => {
  const whatsapp = { number: '+91 98290 12345', message: 'Hi!', label: 'Chat with us' };
  const line = 'Chat with us: https://wa.me/919829012345?text=Hi!';

  it('adds the saved WhatsApp line to each caption, but not to the picture request', async () => {
    const user = userEvent.setup();
    const mock = renderButton({ whatsapp });
    await user.click(await screen.findByRole('button', { name: 'Plan my week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan my week with AI' });
    await user.selectOptions(await within(dialog).findByLabelText(/How many posts\?/), '1');
    expect(
      within(dialog).getByRole('checkbox', { name: /Add my WhatsApp link to each post/ }),
    ).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: /Write 1 posts/ }));
    const list = await within(dialog).findByRole('list', { name: 'Planned posts' });
    expect(within(list).getByRole('textbox', { name: /Caption for/ })).toHaveValue(
      `Caption 1\n\n${line}`,
    );
    await waitFor(() => expect(within(list).getAllByRole('img')).toHaveLength(1));
    expect(bodies(mock, `POST ${BASE}/ai/assist/image`)[0].caption).toBe('Caption 1');
    // The AI request never had it either.
    expect(JSON.stringify(bodies(mock, `POST ${BASE}/ai/assist/week`))).not.toContain('wa.me');

    await user.click(within(dialog).getByRole('button', { name: 'Schedule 1 post' }));
    await waitFor(() => expect(mock.count(`POST ${BASE}/content-packages`)).toBe(1));
    expect(bodies(mock, `POST ${BASE}/content-packages`)[0].caption).toBe(`Caption 1\n\n${line}`);
  });

  it('leaves it out when unticked', async () => {
    const user = userEvent.setup();
    renderButton({ whatsapp });
    await user.click(await screen.findByRole('button', { name: 'Plan my week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan my week with AI' });
    await user.selectOptions(await within(dialog).findByLabelText(/How many posts\?/), '1');
    await user.click(within(dialog).getByRole('checkbox', { name: /Create a picture/ }));
    await user.click(
      within(dialog).getByRole('checkbox', { name: /Add my WhatsApp link to each post/ }),
    );
    await user.click(within(dialog).getByRole('button', { name: /Write 1 posts/ }));
    const list = await within(dialog).findByRole('list', { name: 'Planned posts' });
    expect(within(list).getByRole('textbox', { name: /Caption for/ })).toHaveValue('Caption 1');
  });

  it('is not offered without a saved WhatsApp number', async () => {
    const user = userEvent.setup();
    renderButton({ whatsapp: { number: '', message: 'Hi', label: '' } });
    await user.click(await screen.findByRole('button', { name: 'Plan my week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Plan my week with AI' });
    await within(dialog).findByLabelText(/How many posts\?/);
    expect(within(dialog).queryByRole('checkbox', { name: /WhatsApp/ })).toBeNull();
  });
});

describe('parseHashtags', () => {
  it('keeps valid, unique tags without #', () => {
    expect(parseHashtags('#bread, cake  #Pune #bread not-valid #ಕನ್ನಡ')).toEqual([
      'bread',
      'cake',
      'Pune',
      'ಕನ್ನಡ',
    ]);
    expect(parseHashtags('')).toEqual([]);
  });
});
