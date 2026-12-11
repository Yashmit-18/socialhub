import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aiResult, aiUsage, strictJsonSchema } from '../src/integrations/ai/http.js';
import { reviewQuote } from '../src/modules/ai/assist.service.js';
import { setAiSettingsForTests } from '../src/integrations/ai/settings.js';
import { setSimulatedAiBehaviourForTests } from '../src/integrations/ai/simulated.js';
import {
  AIExecution,
  AIProviderConfig,
  AutomationUsage,
  Membership,
  PublishDestination,
  PublishJob,
} from '../src/models/index.js';
import { AI_TEST_KEYS } from './fakeAi.js';
import { DEFAULT_PASSWORD, as, seedSocialAccounts, seedTeam } from './helpers.js';

/**
 * "Plan my week" (POST /ai/assist/week): one ready-to-edit post per posting time. SIMULATED AI
 * only, with scripted answers: no AI provider is contacted, nothing is saved or published.
 */
const wsUrl = (suffix) => `/api/v1/workspaces/${ws}${suffix}`;
const plan = (token, body) => as(token).post(wsUrl('/ai/assist/week')).send(body);
const TIMES = [
  'Tuesday 9 December, 10:00',
  'Thursday 11 December, 18:30',
  'Saturday 13 December, 09:00',
];

let team;
let ws;
let requests;

function answerWith(json) {
  setSimulatedAiBehaviourForTests((request) => {
    requests.push(request);
    return aiResult({
      text: JSON.stringify(json),
      usage: aiUsage({ inputTokens: 300, outputTokens: 200 }),
      finishReason: 'STOP',
      model: request.model,
      requestId: 'sim-test',
      jsonSchema: request.jsonSchema,
    });
  });
}

async function geminiReady() {
  await as(team.owner.token).put(wsUrl('/ai/providers/gemini')).send({
    apiKey: AI_TEST_KEYS.GEMINI,
    password: DEFAULT_PASSWORD,
    acknowledgeDataSharing: true,
  });
  await as(team.owner.token)
    .patch(wsUrl('/ai/providers/gemini'))
    .send({ defaultModel: 'sim-structured' });
}

const post = (time, caption, extra = {}) => ({
  time,
  title: `Post ${time}`,
  caption,
  hashtags: ['bakery'],
  imagePrompt: 'Fresh bread on a wooden table in morning light',
  ...extra,
});

beforeAll(async () => {
  await Promise.all([AIProviderConfig, AIExecution, AutomationUsage].map((M) => M.init()));
});

beforeEach(async () => {
  team = await seedTeam();
  ws = team.workspace.id;
  requests = [];
  setAiSettingsForTests({ mode: 'SIMULATED' });
});

afterEach(() => {
  setAiSettingsForTests(undefined);
  setSimulatedAiBehaviourForTests(undefined);
});

describe('Plan my week', () => {
  it('writes one post per time, in time order, and records the call', async () => {
    await geminiReady();
    answerWith({
      posts: [
        post(3, 'Weekend treat: our cinnamon rolls are back! 🥐\n\n#weekend #bakery'),
        post(1, 'Good morning! What is your favourite bread?', {
          hashtags: ['#Fresh Bread', 'pune'],
        }),
        post(2, 'Behind the oven: how our sourdough rises overnight.'),
      ],
    });
    const res = await plan(team.editor.token, {
      times: TIMES,
      notes: 'Cinnamon rolls are back on Saturday',
      goal: 'ENGAGEMENT',
      pageName: 'Acme Bakery',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ provider: 'GEMINI', simulated: true, usedRecentPosts: 0 });
    expect(res.body.posts.map((p) => p.time)).toEqual([0, 1, 2]);
    expect(res.body.posts[0]).toEqual({
      time: 0,
      title: 'Post 1',
      caption: 'Good morning! What is your favourite bread?',
      hashtags: ['FreshBread', 'pune'],
      imagePrompt: 'Fresh bread on a wooden table in morning light',
      needsDetails: false,
      poster: null,
    });
    // Hashtags written at the end of a caption are moved to the list.
    expect(res.body.posts[2].caption).toBe('Weekend treat: our cinnamon rolls are back! 🥐');
    expect(res.body.posts[2].hashtags).toEqual(['bakery', 'weekend']);

    const [request] = requests;
    expect(request.prompt).toContain('1. Tuesday 9 December, 10:00');
    expect(request.prompt).toContain('3. Saturday 13 December, 09:00');
    expect(request.prompt).toContain('<notes>\nCinnamon rolls are back on Saturday\n</notes>');
    expect(request.prompt).toContain('Business or Page name: Acme Bakery');
    expect(request.prompt).toContain('Write 3 posts, one for each numbered time.');
    expect(request.system).toContain('Never write placeholders');
    expect(await AIExecution.countDocuments({ source: 'WEEK_PLAN' })).toBe(1);
  });

  it('writes the text for each picture, without numbers the post or notes do not have', async () => {
    await geminiReady();
    answerWith({
      posts: [
        post(1, 'Cinnamon rolls are back this Saturday!', {
          poster: {
            headline: 'Cinnamon Rolls Are Back #weekend',
            subline: 'Only 99 rupees each',
            badge: 'FRESH TODAY',
            cta: 'Call 98290 12345',
          },
        }),
        post(2, 'Our 3 best breads for 2 people', {
          poster: { headline: '3 breads for 2', subline: '', badge: '', cta: 'Order now' },
        }),
        post(3, 'A quiet morning at the bakery', {
          poster: { headline: '   ', subline: 'Come in', badge: 'NEW', cta: '' },
        }),
      ],
    });
    const res = await plan(team.owner.token, { times: TIMES, notes: 'Phone 98290-12345' });
    expect(res.status).toBe(200);
    expect(res.body.posts.map((p) => p.poster)).toEqual([
      // The made-up price is left out; the phone number from the notes stays.
      {
        headline: 'Cinnamon Rolls Are Back',
        subline: '',
        badge: 'FRESH TODAY',
        cta: 'Call 98290 12345',
      },
      { headline: '3 breads for 2', subline: '', badge: '', cta: 'Order now' },
      // No headline: no text on this picture.
      null,
    ]);
    const [request] = requests;
    expect(request.system).toContain('"poster" is the short text printed on the picture');
    expect(request.system).toContain('Never invent prices, discounts, offers');
    const item = request.jsonSchema.properties.posts.items;
    expect(item.required).toContain('poster');
    expect(item.properties.poster.required).toEqual(['headline', 'subline', 'badge', 'cta']);
  });

  it('fills open times in order, skips empty posts and flags placeholders', async () => {
    await geminiReady();
    answerWith({
      posts: [
        post(7, 'Our [price] special is here'),
        post(1, '   '),
        post(1, 'A second post for the first time'),
      ],
    });
    const res = await plan(team.owner.token, { times: TIMES });
    expect(res.status).toBe(200);
    // Time 1 went to the empty post (dropped); the others fill times 2 and 3 in order.
    expect(res.body.posts.map((p) => [p.time, p.needsDetails])).toEqual([
      [1, true],
      [2, false],
    ]);
  });

  it('shows the AI the latest posts of Pages the member can use, unless switched off', async () => {
    await geminiReady();
    const { accounts } = await seedSocialAccounts(ws, team.owner.user.id, {
      pages: 2,
      instagram: 0,
    });
    for (const [i, account] of accounts.entries()) {
      const { insertedId } = await PublishJob.collection.insertOne({
        workspace: team.workspace._id ?? new PublishJob.base.Types.ObjectId(ws),
        content: {
          caption: `Old post number ${i}
with a second line`,
          media: [],
        },
        createdAt: new Date(Date.now() + i),
        createdBy: team.owner.user._id ?? team.owner.user.id,
        idempotencyKey: `old-post-key-${i}-000000000`,
      });
      const job = { _id: insertedId, workspace: new PublishJob.base.Types.ObjectId(ws) };
      await PublishDestination.collection.insertOne({
        workspace: job.workspace,
        job: job._id,
        socialAccount: account._id,
        createdAt: new Date(Date.now() + i),
      });
    }
    // The editor may use only the first Page.
    await Membership.updateOne(
      { _id: team.editor.membershipId },
      { $set: { accountAccess: { mode: 'SELECTED', socialAccounts: [accounts[0]._id] } } },
    );
    answerWith({ posts: [post(1, 'New post')] });
    const res = await plan(team.editor.token, { times: TIMES.slice(0, 1) });
    expect(res.body.usedRecentPosts).toBe(1);
    expect(requests[0].prompt).toContain(
      '<recent_posts>\n- Old post number 0 with a second line\n</recent_posts>',
    );
    expect(requests[0].prompt).not.toContain('Old post number 1');

    await plan(team.editor.token, { times: TIMES.slice(0, 1), avoidRecent: false });
    expect(requests[1].prompt).not.toContain('<recent_posts>');
  });

  it('checks the request and who asks, and says when nothing is usable', async () => {
    await geminiReady();
    answerWith({ posts: [] });
    expect((await plan(team.owner.token, { times: [] })).status).toBe(422);
    expect((await plan(team.owner.token, { times: Array(15).fill('Monday, 10:00') })).status).toBe(
      422,
    );
    expect((await plan(team.owner.token, { times: TIMES, extra: 1 })).status).toBe(422);
    expect((await plan(team.viewer.token, { times: TIMES })).status).toBe(403);
    const none = await plan(team.owner.token, { times: TIMES });
    expect(none.status).toBe(502);
    expect(none.body.error.details.reason).toBe('UNUSABLE_ANSWER');
  });

  it('needs a ready AI provider', async () => {
    const res = await plan(team.owner.token, { times: TIMES });
    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe('NO_PROVIDER_READY');
  });
});

describe('weekly themes in Plan my week', () => {
  it("tells the AI each time's theme", async () => {
    await geminiReady();
    answerWith({ posts: [post(1, 'A tip'), post(2, 'An offer')] });
    const res = await plan(team.owner.token, {
      times: TIMES.slice(0, 2),
      themes: ['A practical tip', ''],
    });
    expect(res.status).toBe(200);
    expect(requests[0].prompt).toContain('1. Tuesday 9 December, 10:00 (theme: A practical tip)');
    expect(requests[0].prompt).toContain('2. Thursday 11 December, 18:30\n');
    expect(requests[0].system).toContain('write that post to fit its theme');
  });

  it("saves the workspace's themes, one per day", async () => {
    const save = (weeklyThemes) =>
      as(team.owner.token).patch(`/api/v1/workspaces/${ws}`).send({ weeklyThemes });
    const res = await save([
      { weekday: 4, theme: 'Special offer' },
      { weekday: 0, theme: 'A practical tip' },
    ]);
    expect(res.body.workspace.weeklyThemes).toEqual([
      { weekday: 0, theme: 'A practical tip' },
      { weekday: 4, theme: 'Special offer' },
    ]);
    expect(
      (
        await save([
          { weekday: 1, theme: 'x' },
          { weekday: 1, theme: 'y' },
        ])
      ).status,
    ).toBe(422);
    const editor = await as(team.editor.token)
      .patch(`/api/v1/workspaces/${ws}`)
      .send({ weeklyThemes: [] });
    expect(editor.status).toBe(403);
  });
});

describe('Translate', () => {
  const translate = (token, body) => as(token).post(wsUrl('/ai/assist/translate')).send(body);

  it('translates the caption, keeping the facts, and records the call', async () => {
    await geminiReady();
    answerWith({ text: 'ताज़ी ब्रेड, हर सुबह! ₹499' });
    const res = await translate(team.editor.token, {
      text: 'Fresh bread, every morning! ₹499',
      language: 'hi',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      text: 'ताज़ी ब्रेड, हर सुबह! ₹499',
      language: 'hi',
      provider: 'GEMINI',
    });
    expect(requests[0].prompt).toContain('Translate into: Hindi');
    expect(requests[0].prompt).toContain('<caption>\nFresh bread, every morning! ₹499\n</caption>');
    expect(requests[0].system).toContain('Keep every fact exactly');
    expect(await AIExecution.countDocuments({ source: 'TRANSLATE' })).toBe(1);
  });

  it('checks the request and who asks, and says when nothing came back', async () => {
    await geminiReady();
    answerWith({ text: '  ' });
    expect((await translate(team.owner.token, { text: '', language: 'hi' })).status).toBe(422);
    expect((await translate(team.owner.token, { text: 'Hi', language: 'xx' })).status).toBe(422);
    expect((await translate(team.viewer.token, { text: 'Hi', language: 'hi' })).status).toBe(403);
    const none = await translate(team.owner.token, { text: 'Hi', language: 'hi' });
    expect(none.status).toBe(502);
  });

  it('writes Plan my week in the chosen language', async () => {
    await geminiReady();
    answerWith({ posts: [post(1, 'नमस्ते')] });
    await plan(team.owner.token, { times: TIMES.slice(0, 1), language: 'mr' });
    expect(requests[0].prompt).toContain('Language: write every post in Marathi');
  });
});

describe('Review to post', () => {
  const reviewPost = (token, body) => as(token).post(wsUrl('/ai/assist/review-post')).send(body);
  const REVIEW =
    'We ordered a birthday cake and it was perfect. The staff were so kind and helpful! Will order again.';

  it('writes a thank-you post with an exact quote from the review', async () => {
    await geminiReady();
    answerWith({
      caption: 'Thank you, Priya S.! 🎂 So happy the birthday cake was perfect.\n\n#thankyou',
      hashtags: ['bakery'],
      quote: 'The staff were so kind and helpful!',
    });
    const res = await reviewPost(team.editor.token, {
      review: REVIEW,
      reviewer: 'Priya S.',
      source: 'GOOGLE',
      pageName: 'Acme Bakery',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      caption: 'Thank you, Priya S.! 🎂 So happy the birthday cake was perfect.',
      hashtags: ['bakery', 'thankyou'],
      quote: 'The staff were so kind and helpful!',
      reviewer: 'Priya S.',
      source: 'Google',
    });
    expect(requests[0].prompt).toContain('Show the customer as: Priya S.');
    expect(requests[0].prompt).toContain('The review was posted on Google');
    expect(requests[0].prompt).toContain(`<review>\n${REVIEW}\n</review>`);
    expect(await AIExecution.countDocuments({ source: 'REVIEW_POST' })).toBe(1);
  });

  it('never puts words in the customer’s mouth: a quote not in the review is replaced', async () => {
    await geminiReady();
    answerWith({ caption: 'Thanks!', hashtags: [], quote: 'Best bakery in the whole world!' });
    const res = await reviewPost(team.owner.token, { review: REVIEW });
    expect(res.body.quote).toBe('We ordered a birthday cake and it was perfect.');
    expect(res.body.source).toBeNull();
    expect(requests[0].prompt).toContain('Show the customer as: no name given');
  });

  it('checks the request and who asks', async () => {
    await geminiReady();
    answerWith({ caption: 'Thanks!', hashtags: [], quote: '' });
    expect((await reviewPost(team.owner.token, { review: 'Nice' })).status).toBe(422);
    expect((await reviewPost(team.owner.token, { review: REVIEW, source: 'YELP' })).status).toBe(
      422,
    );
    expect((await reviewPost(team.viewer.token, { review: REVIEW })).status).toBe(403);
  });
});

describe('strict JSON schemas for Claude and OpenAI', () => {
  it('adds additionalProperties:false to every object and keeps explicit values', () => {
    const schema = {
      type: 'object',
      properties: {
        list: { type: 'array', items: { type: 'object', properties: { a: { type: 'string' } } } },
        free: { type: 'object', properties: {}, additionalProperties: true },
      },
      required: ['list'],
    };
    const strict = strictJsonSchema(schema);
    expect(strict.additionalProperties).toBe(false);
    expect(strict.properties.list.items.additionalProperties).toBe(false);
    expect(strict.properties.free.additionalProperties).toBe(true);
    expect(strict.required).toEqual(['list']);
    // The original is not changed (Gemini gets it as it is).
    expect(schema.additionalProperties).toBeUndefined();
    expect(schema.properties.list.items.additionalProperties).toBeUndefined();
  });
});

describe('reviewQuote', () => {
  it('keeps a real excerpt, trims quote marks, and shortens long sentences', () => {
    expect(reviewQuote('Great  coffee. Lovely staff!', '“lovely staff!”')).toBe('lovely staff!');
    expect(reviewQuote('Great coffee', 'Amazing')).toBe('Great coffee');
    const long = `${'very '.repeat(60)}good.`;
    const short = reviewQuote(long, '');
    expect([...short].length).toBeLessThanOrEqual(160);
    expect(short.endsWith('…')).toBe(true);
  });
});
