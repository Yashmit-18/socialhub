import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aiResult, aiUsage } from '../src/integrations/ai/http.js';
import { setAiSettingsForTests } from '../src/integrations/ai/settings.js';
import { setSimulatedAiBehaviourForTests } from '../src/integrations/ai/simulated.js';
import { AIExecution, AIProviderConfig, AutomationUsage } from '../src/models/index.js';
import { AI_TEST_KEYS } from './fakeAi.js';
import { DEFAULT_PASSWORD, as, seedTeam } from './helpers.js';

/**
 * "Make an AI video" (POST /ai/assist/video-scenes): the AI plans the scenes (a picture
 * description and a label each, a headline and a call to action); the browser makes the
 * pictures and the MP4. SIMULATED AI only, with scripted answers: no AI provider is contacted.
 */
const wsUrl = (suffix) => `/api/v1/workspaces/${ws}${suffix}`;

const picture = (what) =>
  `${what} of a white modern villa township at golden hour, palm trees, warm lights, premium real-estate photo.`;

let team;
let ws;
let requests;

function answerWith(json) {
  setSimulatedAiBehaviourForTests((request) => {
    requests.push(request);
    return aiResult({
      text: JSON.stringify(json),
      usage: aiUsage({ inputTokens: 300, outputTokens: 400 }),
      finishReason: 'STOP',
      model: request.model,
      requestId: 'sim-scenes',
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

const ask = (body, token = team.editor.token) =>
  as(token).post(wsUrl('/ai/assist/video-scenes')).send(body);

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

describe('AI video scenes', () => {
  it('plans the asked number of scenes with the brand details, cleaned for the video', async () => {
    await geminiReady();
    await as(team.owner.token)
      .patch(wsUrl(''))
      .send({
        brandKit: {
          description: 'Luxury villa township',
          location: 'Kota, Rajasthan',
          imageStyle: 'Bright, premium real-estate photos in golden light',
          avoid: 'construction dust',
        },
      });
    answerWith({
      headline: 'Your dream villa in Kota 🏡',
      cta: 'Book a site visit',
      scenes: [
        { picture: picture('A wide drone view'), label: 'Welcome home ✨' },
        { picture: picture('A close-up of the carved front door'), label: '#Luxury details' },
        { picture: '  ', label: 'Empty picture, dropped' },
        { picture: picture('The clubhouse pool at dusk'), label: 'Clubhouse and pool' },
        { picture: picture('The gated entrance at night'), label: 'Safe and gated' },
        { picture: picture('One scene too many'), label: 'Extra' },
      ],
    });

    const res = await ask({
      idea: 'Our villas at sunset',
      caption: 'Book your site visit at Royal Prime today!',
      pageName: 'Royal Prime',
      scenes: 4,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      provider: 'GEMINI',
      simulated: true,
      headline: 'Your dream villa in Kota',
      cta: 'Book a site visit',
    });
    expect(res.body.scenes).toEqual([
      { picture: picture('A wide drone view'), label: 'Welcome home' },
      { picture: picture('A close-up of the carved front door'), label: 'details' },
      { picture: picture('The clubhouse pool at dusk'), label: 'Clubhouse and pool' },
      { picture: picture('The gated entrance at night'), label: 'Safe and gated' },
    ]);

    const [request] = requests;
    expect(request.prompt).toContain('Idea for the video: Our villas at sunset');
    expect(request.prompt).toContain('Number of scenes: exactly 4.');
    expect(request.prompt).toContain('Business name: Royal Prime');
    expect(request.prompt).toContain('About the business: Luxury villa township');
    expect(request.prompt).toContain('Where the business is: Kota, Rajasthan');
    expect(request.prompt).toContain("The brand's visual style for every picture (keep to it)");
    expect(request.prompt).toContain('Never show: construction dust');
    expect(request.prompt).toContain('The post will say (context only): Book your site visit');
    expect(request.system).toContain('No words, letters, numbers, logos or watermarks');
    expect(request.system).toContain('Never invent prices');

    const executions = await AIExecution.find({ workspace: ws }).lean();
    expect(executions.map((e) => [e.source, e.status])).toEqual([['VIDEO_SCENES', 'SUCCEEDED']]);
  });

  it('asks for four scenes by default and leaves the brand style out when asked', async () => {
    await geminiReady();
    await as(team.owner.token)
      .patch(wsUrl(''))
      .send({ brandKit: { imageStyle: 'Pastel watercolour' } });
    answerWith({ headline: '', cta: '', scenes: [{ picture: picture('A view'), label: '' }] });
    const res = await ask({ idea: 'A cup of chai', useBrandStyle: false });
    expect(res.status).toBe(200);
    expect(res.body.scenes).toHaveLength(1);
    expect(requests[0].prompt).toContain('Number of scenes: exactly 4.');
    expect(requests[0].prompt).not.toContain('Pastel watercolour');
  });

  it('refuses viewers, explains when no AI is ready, checks the input and reports an empty plan', async () => {
    const noProvider = await ask({ idea: 'Villas' });
    expect(noProvider.status).toBe(409);

    await geminiReady();
    const viewer = await ask({ idea: 'Villas' }, team.viewer.token);
    expect(viewer.status).toBe(403);

    answerWith({ headline: 'Villas', cta: 'Call us', scenes: [{ picture: 'tiny', label: 'x' }] });
    const empty = await ask({ idea: 'Villas' });
    expect(empty.status).toBe(502);
    expect(empty.body.error.message).toContain('did not plan the video');

    for (const body of [
      { idea: 'x'.repeat(501) },
      { idea: 'Villas', scenes: 2 },
      { idea: 'Villas', scenes: 7 },
    ]) {
      expect((await ask(body)).status).toBe(422);
    }
  });
});
