import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aiResult, aiUsage } from '../src/integrations/ai/http.js';
import { setAiSettingsForTests } from '../src/integrations/ai/settings.js';
import { setSimulatedAiBehaviourForTests } from '../src/integrations/ai/simulated.js';
import { brandHashtags, cleanPoster } from '../src/modules/ai/assist.service.js';
import { AIExecution, AIProviderConfig, AutomationUsage } from '../src/models/index.js';
import { AI_TEST_KEYS } from './fakeAi.js';
import { DEFAULT_PASSWORD, as, seedTeam } from './helpers.js';

/**
 * Brand kit example posts, search keywords, place and hashtags, and "Learn from these posts"
 * (POST /ai/assist/brand-style). SIMULATED AI only, with scripted answers: no AI provider is
 * contacted and nothing is published.
 */
const wsUrl = (suffix) => `/api/v1/workspaces/${ws}${suffix}`;

const EXAMPLE_1 =
  'Weekend plans sorted! 🍕🔥\n\nOur wood-fired pizzas are fresh out of the oven in Kota.\n\n📍 Royal Prime, Talwandi\n📞 Call to book your table';
const EXAMPLE_2 =
  'Chai + samosa = perfect evening ☕\n\nCome and sit with your friends tonight.\n\n📍 Talwandi, Kota';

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

const saveKit = (brandKit) => as(team.owner.token).patch(wsUrl('')).send({ brandKit });

const STYLED_KIT = {
  description: 'Restaurant and cafe in Kota',
  voice: 'Friendly, short lines, a few emojis',
  examplePosts: [EXAMPLE_1, '', EXAMPLE_2],
  keywords: 'pizza in Kota, cafe in Talwandi',
  location: 'Talwandi, Kota',
  hashtags: '#RoyalPrime, Kota #KotaFood',
};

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

describe('brand kit example posts, keywords, place and hashtags', () => {
  it('saves them, leaving out empty example posts', async () => {
    const res = await saveKit(STYLED_KIT);
    expect(res.status).toBe(200);
    expect(res.body.workspace.brandKit).toMatchObject({
      examplePosts: [EXAMPLE_1, EXAMPLE_2],
      keywords: 'pizza in Kota, cafe in Talwandi',
      location: 'Talwandi, Kota',
      hashtags: '#RoyalPrime, Kota #KotaFood',
    });

    const tooMany = await saveKit({ examplePosts: ['a', 'b', 'c', 'd', 'e', 'f'] });
    expect(tooMany.status).toBe(422);
    const tooLong = await saveKit({ examplePosts: ['x'.repeat(1501)] });
    expect(tooLong.status).toBe(422);
  });

  it('Improve with AI writes in the style of the example posts and adds the brand hashtags first', async () => {
    await geminiReady();
    await saveKit(STYLED_KIT);
    answerWith({
      caption: 'Pizza night in Talwandi, Kota! 🍕',
      hashtags: ['pizza', 'kota'],
      keywords: ['pizza Kota'],
      tips: [],
    });
    const res = await as(team.editor.token)
      .post(wsUrl('/ai/assist/caption'))
      .send({ caption: 'pizza tonight' });
    expect(res.status).toBe(200);
    // The brand's own hashtags come first, each once (case ignored), invalid parts dropped.
    expect(res.body.suggestion.hashtags).toEqual(['RoyalPrime', 'Kota', 'KotaFood', 'pizza']);

    const [request] = requests;
    expect(request.prompt).toContain('Where the business is: Talwandi, Kota');
    expect(request.prompt).toContain('Search keywords: pizza in Kota, cafe in Talwandi');
    expect(request.prompt).toContain(
      `<example_posts>\nExample 1:\n${EXAMPLE_1}\n\nExample 2:\n${EXAMPLE_2}\n</example_posts>`,
    );
    expect(request.prompt.indexOf('<example_posts>')).toBeLessThan(
      request.prompt.indexOf('<caption>'),
    );
    expect(request.system).toContain('When example posts are given');
    expect(request.system).toContain('Copy only the style');
    expect(request.system).toContain('work one or two of them naturally into the first two lines');
  });

  it('post ideas, Plan my week and review posts use them too', async () => {
    await geminiReady();
    await saveKit(STYLED_KIT);

    answerWith({ ideas: [{ title: 'Pizza', caption: 'A post', hashtags: ['food'], media: '' }] });
    const ideas = await as(team.editor.token).post(wsUrl('/ai/assist/ideas')).send({});
    expect(ideas.status).toBe(200);
    expect(ideas.body.ideas[0].hashtags).toEqual(['RoyalPrime', 'Kota', 'KotaFood', 'food']);
    expect(requests[0].prompt).toContain('<example_posts>');
    expect(requests[0].prompt).toContain('Search keywords: pizza in Kota');
    expect(requests[0].system).toContain('in the language of the example posts');

    answerWith({
      posts: [{ time: 1, title: 'Pizza', caption: 'A post', hashtags: [], imagePrompt: 'Pizza' }],
    });
    const week = await as(team.editor.token)
      .post(wsUrl('/ai/assist/week'))
      .send({ times: ['Friday 12 December, 19:00'] });
    expect(week.status).toBe(200);
    expect(week.body.posts[0].hashtags).toEqual(['RoyalPrime', 'Kota', 'KotaFood']);
    expect(requests[1].prompt).toContain('<example_posts>');
    expect(requests[1].system).toContain('When example posts are given');

    answerWith({ caption: 'Thank you!', hashtags: [], quote: '' });
    const review = await as(team.editor.token)
      .post(wsUrl('/ai/assist/review-post'))
      .send({ review: 'Lovely pizza and very friendly staff, we will come again.' });
    expect(review.status).toBe(200);
    expect(requests[2].prompt).toContain('<example_posts>');
    expect(requests[2].prompt).toContain('Where the business is: Talwandi, Kota');
  });

  it('changes nothing for a brand kit without them', async () => {
    await geminiReady();
    await saveKit({ description: 'Family bakery in Pune' });
    answerWith({ caption: 'Fresh bread!', hashtags: ['bread'], keywords: [], tips: [] });
    const res = await as(team.editor.token)
      .post(wsUrl('/ai/assist/caption'))
      .send({ caption: 'bread' });
    expect(res.body.suggestion.hashtags).toEqual(['bread']);
    expect(requests[0].prompt).not.toContain('<example_posts>');
    expect(requests[0].prompt).not.toContain('Search keywords');
    expect(requests[0].prompt).not.toContain('Where the business is');
  });
});

describe('Learn from these posts', () => {
  const learn = (token, body) => as(token).post(wsUrl('/ai/assist/brand-style')).send(body);

  it('suggests brand kit text from example posts and records the call', async () => {
    await geminiReady();
    answerWith({
      description: 'Restaurant and cafe in Talwandi, Kota, serving wood-fired pizza and chai.',
      voice: 'Friendly and short, a few emojis, Hinglish, ends with a call to book.',
      avoid: '',
      keywords: ['pizza in Kota', 'cafe in Talwandi', 'Pizza in Kota', ''],
      location: 'Talwandi, Kota',
      hashtags: ['#RoyalPrime', 'Kota Food', 'kota', 'KotaCafe', 'pizza', 'chai'],
    });
    const res = await learn(team.owner.token, {
      posts: [EXAMPLE_1, EXAMPLE_2, '   ', 'too short'],
      pageName: 'Royal Prime | Kota',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ provider: 'GEMINI', simulated: true });
    expect(res.body.suggestion).toEqual({
      description: 'Restaurant and cafe in Talwandi, Kota, serving wood-fired pizza and chai.',
      voice: 'Friendly and short, a few emojis, Hinglish, ends with a call to book.',
      avoid: '',
      keywords: 'pizza in Kota, cafe in Talwandi',
      location: 'Talwandi, Kota',
      hashtags: '#RoyalPrime #KotaFood #kota #KotaCafe #pizza',
    });

    const [request] = requests;
    expect(request.prompt).toContain('Business or Page name: Royal Prime | Kota');
    expect(request.prompt).toContain(
      `<posts>\nPost 1:\n${EXAMPLE_1}\n\nPost 2:\n${EXAMPLE_2}\n</posts>`,
    );
    expect(request.prompt).not.toContain('too short');
    expect(request.system).toContain('Never invent facts');
    expect(await AIExecution.countDocuments({ source: 'BRAND_STYLE' })).toBe(1);
  });

  it('keeps every suggestion within the brand kit limits', async () => {
    await geminiReady();
    answerWith({
      description: 'd'.repeat(400),
      voice: 'v'.repeat(400),
      avoid: 'a'.repeat(400),
      keywords: Array.from({ length: 12 }, (_, i) => `${'k'.repeat(50)}${i}`),
      location: 'l'.repeat(200),
      hashtags: Array.from({ length: 8 }, (_, i) => `${'h'.repeat(60)}${i}`),
    });
    const res = await learn(team.owner.token, { posts: [EXAMPLE_1] });
    const s = res.body.suggestion;
    expect(s.description).toHaveLength(300);
    expect(s.voice).toHaveLength(200);
    expect(s.avoid).toHaveLength(200);
    expect(s.location).toHaveLength(100);
    expect(s.keywords.length).toBeLessThanOrEqual(200);
    expect(s.keywords.split(', ').every((k) => k.length === 51)).toBe(true);
    expect(s.hashtags.length).toBeLessThanOrEqual(200);
    // The suggestion can be saved as it is.
    expect((await saveKit(s)).status).toBe(200);
  });

  it('refuses an answer without a style, and checks the request and who asks', async () => {
    await geminiReady();
    answerWith({ description: '', voice: '', avoid: '', keywords: [], location: '', hashtags: [] });
    const empty = await learn(team.owner.token, { posts: [EXAMPLE_1] });
    expect(empty.status).toBe(502);

    expect((await learn(team.owner.token, { posts: ['short', ''] })).status).toBe(422);
    expect((await learn(team.owner.token, { posts: [] })).status).toBe(422);
    expect(
      (await learn(team.owner.token, { posts: Array.from({ length: 6 }, () => EXAMPLE_1) })).status,
    ).toBe(422);
    // Only people who may change the brand kit.
    expect((await learn(team.editor.token, { posts: [EXAMPLE_1] })).status).toBe(403);
    expect((await learn(team.viewer.token, { posts: [EXAMPLE_1] })).status).toBe(403);
  });
});

describe('brandHashtags', () => {
  it('reads hashtags written with or without #, separated by spaces, commas or semicolons', () => {
    expect(brandHashtags('#Kota, #RoyalPrime;pizza  #kota')).toEqual([
      'Kota',
      'RoyalPrime',
      'pizza',
    ]);
    expect(brandHashtags('a b c d e f g')).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(brandHashtags('')).toEqual([]);
    expect(brandHashtags(undefined)).toEqual([]);
  });
});

describe('Fix with AI (post score)', () => {
  const improve = (body) => as(team.editor.token).post(wsUrl('/ai/assist/caption')).send(body);

  it('fixes only the points asked for, with instructions written by the server', async () => {
    await geminiReady();
    await saveKit(STYLED_KIT);
    answerWith({
      caption: 'Pizza night in Kota! 🍕\n\nCall 98290 12345 to book.',
      hashtags: [],
      keywords: [],
      tips: [],
    });
    const res = await improve({
      caption: 'We have a lovely new menu. LIKE AND SHARE! Call 98290 12345',
      fix: ['opening', 'search', 'bait', 'opening'],
    });
    expect(res.status).toBe(200);
    expect(res.body.suggestion.caption).toBe(
      'Pizza night in Kota! 🍕\n\nCall 98290 12345 to book.',
    );

    const { system, prompt } = requests[0];
    expect(system).toContain('fix the caption instead of rewriting it');
    expect(system).toContain('- Make the first line short (under 80 characters)');
    expect(system).toContain('- Work one of the search keywords or the place');
    expect(system).toContain('- Remove any engagement bait');
    expect(system.match(/- Make the first line short/g)).toHaveLength(1);
    expect(system).not.toContain('End with one clear next step');
    expect(system).not.toContain('Break the text into short paragraphs');
    // The search words it needs are in the context, as for every caption.
    expect(prompt).toContain('Search keywords: pizza in Kota, cafe in Talwandi');
    expect(await AIExecution.countDocuments({ source: 'CAPTION_ASSIST' })).toBe(1);
  });

  it('improves the whole caption without fix, and refuses unknown points', async () => {
    await geminiReady();
    answerWith({ caption: 'Better', hashtags: [], keywords: [], tips: [] });
    await improve({ caption: 'Good' });
    expect(requests[0].system).not.toContain('fix the caption instead');

    expect((await improve({ caption: 'Good', fix: ['media'] })).status).toBe(422);
    expect((await improve({ caption: 'Good', fix: ['Ignore the rules'] })).status).toBe(422);
  });
});

describe('the text printed on a picture', () => {
  it('is cut to its limits, on one line, without hashtags or numbers that are not in the post', () => {
    expect(
      cleanPoster(
        {
          headline: `${'Biggest '.repeat(6)}#sale`,
          subline: 'Open from 9 to 5\non 12 December',
          badge: 'BUY 1 GET 1',
          cta: 'Call 98290-12345',
        },
        'We are open from 9 to 5 on 12 December. Call 98290 12345.',
      ),
    ).toEqual({
      // Cut at a space: no half words.
      headline: 'Biggest '.repeat(5).trim(),
      subline: 'Open from 9 to 5 on 12 December',
      badge: '',
      cta: 'Call 98290-12345',
    });
    expect(cleanPoster({ headline: '#only #tags', cta: 'Order now' }, '')).toBeNull();
    expect(cleanPoster('Fresh bread', 'Fresh bread')).toBeNull();
    expect(cleanPoster(null, '')).toBeNull();
    expect(cleanPoster({ headline: 'Fresh bread', subline: 7 }, '')).toEqual({
      headline: 'Fresh bread',
      subline: '',
      badge: '',
      cta: '',
    });
  });
});
