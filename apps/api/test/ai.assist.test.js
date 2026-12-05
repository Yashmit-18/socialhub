import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aiResult, aiUsage } from '../src/integrations/ai/http.js';
import { setAiSettingsForTests } from '../src/integrations/ai/settings.js';
import { setSimulatedAiBehaviourForTests } from '../src/integrations/ai/simulated.js';
import {
  AIExecution,
  AIProviderConfig,
  AutomationUsage,
  SharingTask,
} from '../src/models/index.js';
import { AI_TEST_KEYS } from './fakeAi.js';
import { DEFAULT_PASSWORD, as, seedTeam } from './helpers.js';

/**
 * AI writing help (docs/AI_PROVIDERS.md, "Writing help"): "Improve with AI" for a caption and
 * a version of a share for one Facebook Group. SIMULATED mode only, with scripted answers: no
 * AI provider is contacted and nothing is published or shared.
 */
const wsUrl = (suffix) => `/api/v1/workspaces/${ws}${suffix}`;

let team;
let ws;
let requests;

/** Answers every generation with `json` (as the provider's structured output). */
function answerWith(json) {
  setSimulatedAiBehaviourForTests((request) => {
    requests.push(request);
    const text = typeof json === 'string' ? json : JSON.stringify(json);
    return aiResult({
      text,
      usage: aiUsage({ inputTokens: 120, outputTokens: 80 }),
      finishReason: 'STOP',
      model: request.model,
      requestId: 'sim-test',
      jsonSchema: request.jsonSchema,
    });
  });
}

async function geminiReady(model = 'sim-structured') {
  const saved = await as(team.owner.token).put(wsUrl('/ai/providers/gemini')).send({
    apiKey: AI_TEST_KEYS.GEMINI,
    password: DEFAULT_PASSWORD,
    acknowledgeDataSharing: true,
  });
  expect(saved.status).toBe(200);
  const patched = await as(team.owner.token)
    .patch(wsUrl('/ai/providers/gemini'))
    .send({ defaultModel: model });
  expect(patched.status).toBe(200);
}

const improve = (token, body) => as(token).post(wsUrl('/ai/assist/caption')).send(body);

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

describe('Improve with AI', () => {
  it('returns a better caption, clean hashtags and keywords, and records the call', async () => {
    await geminiReady();
    answerWith({
      caption: 'Fresh bread, every morning! 🥖\nCome by before 10.\n\n#bakery #London',
      hashtags: ['#bakery', 'fresh bread', 'Bakery', 'sourdough', 'not valid!'],
      keywords: ['bakery near me', ' sourdough  London ', 'bakery near me'],
      tips: ['Add a photo of the bread.'],
    });
    const res = await improve(team.editor.token, {
      caption: 'we have bread',
      goal: 'SALES',
      pageName: 'Acme Bakery',
      keywords: ['bread'],
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ provider: 'GEMINI', simulated: true });
    expect(res.body.suggestion).toEqual({
      // Hashtags the model put at the end of the caption move to the list.
      caption: 'Fresh bread, every morning! 🥖\nCome by before 10.',
      hashtags: ['bakery', 'freshbread', 'sourdough', 'London'],
      keywords: ['bakery near me', 'sourdough London'],
      tips: ['Add a photo of the bread.'],
    });

    // Only the caption and the context named in the request were sent.
    const [request] = requests;
    expect(request.provider).toBe('GEMINI');
    expect(request.model).toBe('sim-structured');
    expect(request.prompt).toContain('<caption>\nwe have bread\n</caption>');
    expect(request.prompt).toContain('Page or business name: Acme Bakery');
    expect(request.prompt).toContain('Goal: bring enquiries, visits or orders');
    expect(request.jsonSchema.required).toEqual(['caption', 'hashtags', 'keywords', 'tips']);

    // Recorded with numbers only: no text is stored.
    const execution = await AIExecution.findOne({ workspace: ws }).lean();
    expect(execution).toMatchObject({ source: 'CAPTION_ASSIST', status: 'SUCCEEDED' });
    expect(JSON.stringify(execution)).not.toContain('bread');
  });

  it('needs a provider with a default model, AI switched on, and the right role', async () => {
    const none = await improve(team.owner.token, { caption: 'Hello' });
    expect(none.status).toBe(409);
    expect(none.body.error.details.reason).toBe('NO_PROVIDER_READY');

    await geminiReady();
    answerWith({ caption: 'Hello there', hashtags: [], keywords: [], tips: [] });
    expect((await improve(team.viewer.token, { caption: 'Hello' })).status).toBe(403);
    expect((await improve(team.owner.token, { caption: '   ' })).status).toBe(422);

    setAiSettingsForTests({ mode: 'DISABLED' });
    const off = await improve(team.owner.token, { caption: 'Hello' });
    expect(off.status).toBe(503);
    expect(off.body.error.code).toBe('AI_DISABLED');
  });

  it('says so when the provider fails or answers with something unusable', async () => {
    await geminiReady('sim-fail-quota');
    const quota = await improve(team.owner.token, { caption: 'Hello' });
    expect(quota.status).toBe(502);
    expect(quota.body.error.details).toMatchObject({ kind: 'QUOTA_EXHAUSTED', provider: 'GEMINI' });
    expect(await AIExecution.countDocuments({ status: 'FAILED' })).toBe(1);

    await as(team.owner.token)
      .patch(wsUrl('/ai/providers/gemini'))
      .send({ defaultModel: 'sim-structured' });
    answerWith('this is not JSON');
    const junk = await improve(team.owner.token, { caption: 'Hello' });
    expect(junk.status).toBe(502);
    expect(junk.body.error.details.reason).toBe('UNUSABLE_ANSWER');

    answerWith({ caption: '#only #hashtags', hashtags: [], keywords: [], tips: [] });
    const empty = await improve(team.owner.token, { caption: 'Hello' });
    expect(empty.status).toBe(502);
  });

  it('skips a provider that is switched off', async () => {
    await geminiReady();
    await as(team.owner.token).patch(wsUrl('/ai/providers/gemini')).send({ enabled: false });
    const res = await improve(team.owner.token, { caption: 'Hello' });
    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe('NO_PROVIDER_READY');
  });
});

describe('a version for one Facebook Group', () => {
  async function openTask(groupExtra = {}, message = 'Our autumn menu is here. Pumpkin soup £4.') {
    const group = await as(team.owner.token)
      .post(wsUrl('/facebook-groups'))
      .send({
        name: 'Camden Foodies',
        url: 'https://www.facebook.com/groups/camdenfoodies',
        tags: ['food', 'camden'],
        notes: 'No prices in posts. Promotions only on Fridays.',
        ...groupExtra,
      });
    expect(group.status).toBe(201);
    const share = await as(team.owner.token)
      .post(wsUrl('/group-shares'))
      .send({ title: 'Autumn menu', message, groupIds: [group.body.group.id] });
    expect(share.status).toBe(201);
    return (await SharingTask.findOne({ workspace: ws }).lean())._id.toString();
  }
  const write = (token, taskId) =>
    as(token)
      .post(wsUrl(`/sharing-tasks/${taskId}/ai-version`))
      .send({});

  it('writes the group its own text, following its rules, and Copy uses it', async () => {
    await geminiReady();
    const taskId = await openTask();
    answerWith({ text: 'Hi Camden foodies! Our autumn menu has arrived, pumpkin soup included.' });
    const res = await write(team.editor.token, taskId);
    expect(res.status).toBe(200);
    expect(res.body.task).toMatchObject({
      id: taskId,
      message: 'Hi Camden foodies! Our autumn menu has arrived, pumpkin soup included.',
      messageByAi: { provider: 'GEMINI', simulated: true },
    });
    expect(res.body.task.share.message).toBe('Our autumn menu is here. Pumpkin soup £4.');
    const [request] = requests;
    expect(request.prompt).toContain('Group name: Camden Foodies');
    expect(request.prompt).toContain('Group topics: food, camden');
    expect(request.prompt).toContain(
      'Group rules: No prices in posts. Promotions only on Fridays.',
    );
    expect(request.prompt).toContain('<post>\nOur autumn menu is here. Pumpkin soup £4.\n</post>');
    expect(await AIExecution.countDocuments({ source: 'GROUP_VERSION' })).toBe(1);

    // The version can be edited by hand, or cleared to share the original text again.
    const edited = await as(team.editor.token)
      .patch(wsUrl(`/sharing-tasks/${taskId}`))
      .send({ message: 'My own words' });
    expect(edited.body.task).toMatchObject({ message: 'My own words', messageByAi: null });
    const cleared = await as(team.editor.token)
      .patch(wsUrl(`/sharing-tasks/${taskId}`))
      .send({ message: null });
    expect(cleared.body.task.message).toBeNull();
  });

  it('only for an open task with text, by someone who may work on it', async () => {
    await geminiReady();
    answerWith({ text: 'A version' });
    const taskId = await openTask();
    expect((await write(team.viewer.token, taskId)).status).toBe(403);
    expect((await write(team.owner.token, '0'.repeat(24))).status).toBe(404);

    // Assigned to the admin: the editor may not write it.
    await as(team.owner.token)
      .patch(wsUrl(`/sharing-tasks/${taskId}`))
      .send({ assigneeId: team.admin.user.id });
    expect((await write(team.editor.token, taskId)).status).toBe(403);

    await as(team.owner.token)
      .patch(wsUrl(`/sharing-tasks/${taskId}`))
      .send({ status: 'DONE' });
    const done = await write(team.owner.token, taskId);
    expect(done.status).toBe(409);
    expect(done.body.error.details.reason).toBe('TASK_NOT_OPEN');
    const editDone = await as(team.owner.token)
      .patch(wsUrl(`/sharing-tasks/${taskId}`))
      .send({ message: 'Too late' });
    expect(editDone.status).toBe(409);
    expect(requests).toHaveLength(0);
  });
});

describe('post ideas', () => {
  const ideas = (token, body = {}) => as(token).post(wsUrl('/ai/assist/ideas')).send(body);

  it('returns ready-to-edit ideas with clean hashtags, and sends only the topic and context', async () => {
    await geminiReady();
    answerWith({
      ideas: [
        {
          title: 'Behind the oven',
          caption: 'Ever wondered when our bread is made? At [time] every morning! 🥖\n\n#bakery',
          hashtags: ['#fresh bread', 'local'],
          media: 'A short video of the baker at work',
        },
        { title: 'Empty', caption: '   ', hashtags: [], media: '' },
        {
          title: 'Ask followers',
          caption: 'Sourdough or rye: which one is yours?',
          hashtags: ['bread'],
          media: 'Two loaves side by side',
        },
      ],
    });
    const res = await ideas(team.editor.token, {
      topic: 'New sourdough this week',
      goal: 'ENGAGEMENT',
      pageName: 'Acme Bakery',
      count: 3,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ provider: 'GEMINI', simulated: true });
    // An idea without a caption is left out.
    expect(res.body.ideas).toEqual([
      {
        title: 'Behind the oven',
        caption: 'Ever wondered when our bread is made? At [time] every morning! 🥖',
        hashtags: ['freshbread', 'local', 'bakery'],
        media: 'A short video of the baker at work',
      },
      {
        title: 'Ask followers',
        caption: 'Sourdough or rye: which one is yours?',
        hashtags: ['bread'],
        media: 'Two loaves side by side',
      },
    ]);
    const [request] = requests;
    expect(request.prompt).toContain('Business or Page name: Acme Bakery');
    expect(request.prompt).toContain('<topic>\nNew sourdough this week\n</topic>');
    expect(request.prompt).toContain('Goal: get comments and conversation from followers');
    expect(request.prompt).toContain('Number of ideas: 3');
    expect(await AIExecution.countDocuments({ source: 'POST_IDEAS' })).toBe(1);
  });

  it('works without a topic, refuses bad counts and viewers, and says when nothing is usable', async () => {
    await geminiReady();
    answerWith({ ideas: [{ title: 'x', caption: 'A post', hashtags: [], media: '' }] });
    const plain = await ideas(team.owner.token);
    expect(plain.status).toBe(200);
    expect(requests[0].prompt).toContain('No topic given');
    expect((await ideas(team.owner.token, { count: 11 })).status).toBe(422);
    expect((await ideas(team.owner.token, { count: 2 })).status).toBe(422);
    expect((await ideas(team.viewer.token)).status).toBe(403);

    answerWith({ ideas: [] });
    const none = await ideas(team.owner.token);
    expect(none.status).toBe(502);
    expect(none.body.error.details.reason).toBe('UNUSABLE_ANSWER');
  });

  it('writes in the brand voice from the brand kit', async () => {
    await geminiReady();
    await as(team.owner.token)
      .patch(`/api/v1/workspaces/${ws}`)
      .send({
        brandKit: {
          description: 'Family bakery in Pune',
          voice: 'Warm and friendly',
          avoid: 'cheap',
        },
      });
    answerWith({ ideas: [{ title: 'x', caption: 'A post', hashtags: [], media: '' }] });
    await ideas(team.owner.token);
    expect(requests[0].prompt).toContain('About the business: Family bakery in Pune');
    expect(requests[0].prompt).toContain(
      'Brand tone of voice (always write like this): Warm and friendly',
    );
    expect(requests[0].prompt).toContain('Never use these words or topics: cheap');
  });
});
