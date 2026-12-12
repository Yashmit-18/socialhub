import { z } from 'zod';
import {
  PERMISSIONS,
  hasPermission,
  aiCaptionAssistSchema,
  aiImageSchema,
  aiPostIdeasSchema,
  aiWeekPlanSchema,
  aiTranslateSchema,
  aiVideoPromptSchema,
  aiVideoScenesSchema,
  aiReviewPostSchema,
  aiBrandStyleSchema,
  aiExecutionQuerySchema,
  objectIdSchema,
  aiProviderFromSlug,
  aiProviderParamsSchema,
  aiUsageQuerySchema,
  aiPictureDesignsSchema,
  removeAiProviderKeySchema,
  saveAiProviderKeySchema,
  testAiProviderSchema,
  updateAiProviderSchema,
} from '@socialhub/shared';
import { clientContext } from '../../middleware/requestContext.js';
import { validate } from '../../middleware/validate.js';
import { requirePermission } from '../../middleware/workspaceAccess.js';
import * as ai from './ai.service.js';
import * as assist from './assist.service.js';
import * as pictureDesigns from './pictureDesigns.service.js';

const taskParams = z.object({ taskId: objectIdSchema });

const passThrough = (_req, _res, next) => next();

/**
 * AI providers (docs/AI_PROVIDERS.md), mounted on the workspace router (membership is already
 * enforced). Every member may read the status; owners and admins manage the keys and read the
 * usage; members who may use AI list a provider's models. Saving and removing a key need the
 * person's password, so they share the limiter for failed password-confirmed actions.
 */
export function mountAiRoutes(scoped, { sensitiveLimiter = passThrough } = {}) {
  const manage = requirePermission(PERMISSIONS.AI_PROVIDERS_MANAGE);
  const use = requirePermission(PERMISSIONS.AI_USE);
  const usage = requirePermission(PERMISSIONS.AI_USAGE_READ);
  const params = validate({ params: aiProviderParamsSchema });
  const provider = (req) => aiProviderFromSlug(req.valid.params.provider);

  // Writing help: sends the text the person asks about to the workspace's AI provider, when they
  // press the button. Nothing is published or shared by these routes.
  scoped.post(
    '/ai/assist/caption',
    use,
    requirePermission(PERMISSIONS.CONTENT_CREATE),
    validate({ body: aiCaptionAssistSchema }),
    async (req, res) => {
      res.json(await assist.improveCaption(req.workspace, req.user, req.valid.body));
    },
  );

  scoped.post(
    '/ai/assist/ideas',
    use,
    requirePermission(PERMISSIONS.CONTENT_CREATE),
    validate({ body: aiPostIdeasSchema }),
    async (req, res) => {
      res.json(await assist.suggestPostIdeas(req.workspace, req.user, req.valid.body));
    },
  );

  scoped.post(
    '/ai/assist/review-post',
    use,
    requirePermission(PERMISSIONS.CONTENT_CREATE),
    validate({ body: aiReviewPostSchema }),
    async (req, res) => {
      res.json(await assist.reviewToPost(req.workspace, req.user, req.valid.body));
    },
  );

  // Brand kit "Learn from these posts": only people who may change the brand kit.
  scoped.post(
    '/ai/assist/brand-style',
    use,
    requirePermission(PERMISSIONS.WORKSPACE_UPDATE),
    validate({ body: aiBrandStyleSchema }),
    async (req, res) => {
      res.json(await assist.suggestBrandStyle(req.workspace, req.user, req.valid.body));
    },
  );

  scoped.post(
    '/ai/assist/translate',
    use,
    requirePermission(PERMISSIONS.CONTENT_CREATE),
    validate({ body: aiTranslateSchema }),
    async (req, res) => {
      res.json(await assist.translateCaption(req.workspace, req.user, req.valid.body));
    },
  );

  // "Make a video with Google Flow": a prompt the person copies into Flow themselves.
  scoped.post(
    '/ai/assist/video-prompt',
    use,
    requirePermission(PERMISSIONS.CONTENT_CREATE),
    validate({ body: aiVideoPromptSchema }),
    async (req, res) => {
      res.json(await assist.writeVideoPrompt(req.workspace, req.user, req.valid.body));
    },
  );

  // "Make an AI video": the scenes; the browser makes a free AI picture of each and the MP4.
  scoped.post(
    '/ai/assist/video-scenes',
    use,
    requirePermission(PERMISSIONS.CONTENT_CREATE),
    validate({ body: aiVideoScenesSchema }),
    async (req, res) => {
      res.json(await assist.writeVideoScenes(req.workspace, req.user, req.valid.body));
    },
  );

  scoped.post(
    '/ai/assist/week',
    use,
    requirePermission(PERMISSIONS.CONTENT_CREATE),
    validate({ body: aiWeekPlanSchema }),
    async (req, res) => {
      res.json(await assist.planWeek(req.workspace, req.membership, req.user, req.valid.body));
    },
  );

  scoped.post(
    '/ai/assist/image',
    use,
    requirePermission(PERMISSIONS.CONTENT_CREATE),
    validate({ body: aiImageSchema }),
    async (req, res) => {
      res
        .status(201)
        .json(
          await assist.createImage(req.workspace, req.user, req.valid.body, clientContext(req)),
        );
    },
  );

  scoped.post(
    '/sharing-tasks/:taskId/ai-version',
    use,
    requirePermission(PERMISSIONS.SHARING_TASKS_COMPLETE),
    validate({ params: taskParams }),
    async (req, res) => {
      res.json(
        await assist.writeGroupVersion(
          req.workspace,
          req.membership,
          req.user,
          req.valid.params.taskId,
        ),
      );
    },
  );

  // Brand kit › Picture designs: who makes the AI pictures and the pictures they follow. Members
  // who may use AI read it (the image dialog says what goes along); owners and admins change it.
  scoped.get('/ai/picture-designs', use, async (req, res) => {
    const view = await pictureDesigns.getPictureDesigns(req.workspace);
    // What "the server's own picture service" is here: 'CLOUDFLARE' (free), 'GEMINI' or null.
    res.json({ pictureDesigns: { ...view.pictureDesigns, serverService: assist.imageService() } });
  });

  scoped.put(
    '/ai/picture-designs',
    requirePermission(PERMISSIONS.WORKSPACE_UPDATE),
    validate({ body: aiPictureDesignsSchema }),
    async (req, res) => {
      res.json(
        await pictureDesigns.updatePictureDesigns(
          req.workspace,
          req.user,
          req.valid.body,
          clientContext(req),
        ),
      );
    },
  );

  scoped.get('/ai/status', async (req, res) => {
    const status = await ai.getStatus(req.workspace, req.membership);
    // "Create image with AI": which service, whether it is free and the shapes it makes.
    const images = hasPermission(req.membership.role, PERMISSIONS.AI_USE)
      ? await assist.imageOptions(req.workspace)
      : null;
    res.json({ ...status, images });
  });

  scoped.get('/ai/providers', manage, async (req, res) => {
    res.json(await ai.listProviders(req.workspace));
  });

  scoped.put(
    '/ai/providers/:provider',
    manage,
    sensitiveLimiter,
    validate({ params: aiProviderParamsSchema, body: saveAiProviderKeySchema }),
    async (req, res) => {
      res.json(
        await ai.saveKey(
          req.workspace,
          req.user,
          provider(req),
          req.valid.body,
          clientContext(req),
        ),
      );
    },
  );

  scoped.patch(
    '/ai/providers/:provider',
    manage,
    validate({ params: aiProviderParamsSchema, body: updateAiProviderSchema }),
    async (req, res) => {
      res.json(
        await ai.updateProvider(
          req.workspace,
          req.user,
          provider(req),
          req.valid.body,
          clientContext(req),
        ),
      );
    },
  );

  scoped.delete(
    '/ai/providers/:provider',
    manage,
    sensitiveLimiter,
    validate({ params: aiProviderParamsSchema, body: removeAiProviderKeySchema }),
    async (req, res) => {
      await ai.removeKey(
        req.workspace,
        req.user,
        provider(req),
        req.valid.body,
        clientContext(req),
      );
      res.status(204).end();
    },
  );

  scoped.post(
    '/ai/providers/:provider/test',
    manage,
    validate({ params: aiProviderParamsSchema, body: testAiProviderSchema.optional() }),
    async (req, res) => {
      res.json(await ai.testProvider(req.workspace, req.user, provider(req), req.valid.body ?? {}));
    },
  );

  scoped.get('/ai/providers/:provider/models', use, params, async (req, res) => {
    res.json(await ai.listModels(req.workspace, req.membership, provider(req)));
  });

  scoped.get('/ai/usage', usage, validate({ query: aiUsageQuerySchema }), async (req, res) => {
    res.json(await ai.getUsage(req.workspace, req.valid.query));
  });

  scoped.get(
    '/ai/executions',
    usage,
    validate({ query: aiExecutionQuerySchema }),
    async (req, res) => {
      res.json(await ai.listExecutions(req.workspace, req.valid.query));
    },
  );
}
