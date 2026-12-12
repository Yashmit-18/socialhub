import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aiResult, aiUsage } from '../src/integrations/ai/http.js';
import { setAiSettingsForTests } from '../src/integrations/ai/settings.js';
import { setSimulatedAiBehaviourForTests } from '../src/integrations/ai/simulated.js';
import { AIExecution, AIProviderConfig, AutomationUsage } from '../src/models/index.js';
import { AI_TEST_KEYS } from './fakeAi.js';
import { DEFAULT_PASSWORD, as, seedTeam } from './helpers.js';

/**
 * "Make a video with Google Flow" (POST /ai/assist/video-prompt): the AI writes the scene and
 * the server adds the shape, the sound and "no text on screen". SIMULATED AI only, with
 * scripted answers: no AI provider is contacted, nothing is sent to Google Flow and nothing is
 * published.
 */
const wsUrl = (suffix) => `/api/v1/workspaces/${ws}${suffix}`;

const SCENE =
  'A slow drone fly-over of a white modern villa township at golden hour, palm trees swaying, warm lights glowing in the windows, cinematic and premium.';

let team;
let ws;
let requests;

function answerWith(json) {
  setSimulatedAiBehaviourForTests((request) => {
    requests.push(request);
    return aiResult({
      text: JSON.stringify(json),
      usage: aiUsage({ inputTokens: 200, outputTokens: 120 }),
      finishReason: 'STOP',
      model: request.model,
      requestId: 'sim-video',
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
  as(token).post(wsUrl('/ai/assist/video-prompt')).send(body);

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

describe('video prompt for Google Flow', () => {
  it('writes the scene with the brand details and adds shape, sound and no-text lines', async () => {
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
    answerWith({ scene: `  ${SCENE}\n\n` });

    const res = await ask({
      idea: 'Our villas at sunset',
      caption: 'Book your site visit at Royal Prime today!',
      pageName: 'Royal Prime',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ provider: 'GEMINI', simulated: true });
    expect(res.body.prompt).toBe(
      `${SCENE} Vertical 9:16 video for Reels: keep the main subject in the centre of the frame. Audio: natural sounds of the scene only, no music and no speech. No on-screen text, captions, subtitles, logos or watermarks.`,
    );

    const [request] = requests;
    expect(request.prompt).toContain('Idea for the video: Our villas at sunset');
    expect(request.prompt).toContain('Shape: tall (9:16)');
    expect(request.prompt).toContain('Business name: Royal Prime');
    expect(request.prompt).toContain('About the business: Luxury villa township');
    expect(request.prompt).toContain('Where the business is: Kota, Rajasthan');
    expect(request.prompt).toContain(
      "The brand's visual style (keep to it): Bright, premium real-estate photos",
    );
    expect(request.prompt).toContain('Never show: construction dust');
    expect(request.prompt).toContain('The post will say (context only): Book your site visit');
    expect(request.system).toContain('Do not describe sound');
    expect(request.system).toContain('Never invent prices');

    const executions = await AIExecution.find({ workspace: ws }).lean();
    expect(executions.map((e) => [e.source, e.status])).toEqual([['VIDEO_PROMPT', 'SUCCEEDED']]);
  });

  it('puts the exact words of a voice-over in the prompt, and needs them', async () => {
    await geminiReady();
    answerWith({ scene: SCENE });

    const res = await ask({
      idea: 'Villas at sunset',
      shape: '16:9',
      sound: 'voice',
      speech: 'Your dream home in Kota is "ready"',
      useBrandStyle: false,
    });
    expect(res.status).toBe(200);
    expect(res.body.prompt).toContain('Wide 16:9 video.');
    expect(res.body.prompt).toContain(
      `Audio: a warm, clear voice-over says exactly: "Your dream home in Kota is 'ready'" No other speech`,
    );
    expect(requests[0].prompt).toContain('Shape: wide (16:9).');

    const missing = await ask({ idea: 'Villas', sound: 'voice' });
    expect(missing.status).toBe(422);
    expect(JSON.stringify(missing.body)).toContain('Write what the voice says');
  });

  it('leaves the brand style out when asked', async () => {
    await geminiReady();
    await as(team.owner.token)
      .patch(wsUrl(''))
      .send({ brandKit: { imageStyle: 'Pastel watercolour' } });
    answerWith({ scene: SCENE });
    const res = await ask({ idea: 'A cup of chai', useBrandStyle: false, sound: 'music' });
    expect(res.status).toBe(200);
    expect(requests[0].prompt).not.toContain('Pastel watercolour');
    expect(res.body.prompt).toContain('Audio: soft background music');
  });

  it('refuses viewers, explains when no AI is ready, and reports an empty answer', async () => {
    const noProvider = await ask({ idea: 'Villas' });
    expect(noProvider.status).toBe(409);

    await geminiReady();
    const viewer = await ask({ idea: 'Villas' }, team.viewer.token);
    expect(viewer.status).toBe(403);

    answerWith({ scene: '   ' });
    const empty = await ask({ idea: 'Villas' });
    expect(empty.status).toBe(502);
    expect(empty.body.error.message).toContain('did not write a video prompt');

    const tooLong = await ask({ idea: 'x'.repeat(501) });
    expect(tooLong.status).toBe(422);
  });
});
