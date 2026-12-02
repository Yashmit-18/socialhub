import { z } from 'zod';
import {
  PERMISSIONS,
  captionTemplateSchema,
  captionTemplateUpdateSchema,
  objectIdSchema,
} from '@socialhub/shared';
import { clientContext } from '../../middleware/requestContext.js';
import { validate } from '../../middleware/validate.js';
import { requirePermission } from '../../middleware/workspaceAccess.js';
import * as templates from './captionTemplate.service.js';

const params = z.object({ templateId: objectIdSchema });

/**
 * Saved captions, mounted on the workspace router (membership is already enforced). They are
 * part of composing, so every call needs content:create.
 */
export function mountCaptionTemplateRoutes(scoped) {
  const compose = requirePermission(PERMISSIONS.CONTENT_CREATE);

  scoped.get('/caption-templates', compose, async (req, res) => {
    res.json(await templates.listTemplates(req.workspace, req.membership, req.user));
  });

  scoped.post(
    '/caption-templates',
    compose,
    validate({ body: captionTemplateSchema }),
    async (req, res) => {
      res
        .status(201)
        .json(
          await templates.createTemplate(
            req.workspace,
            req.membership,
            req.user,
            req.valid.body,
            clientContext(req),
          ),
        );
    },
  );

  scoped.patch(
    '/caption-templates/:templateId',
    compose,
    validate({ params, body: captionTemplateUpdateSchema }),
    async (req, res) => {
      res.json(
        await templates.updateTemplate(
          req.workspace,
          req.membership,
          req.user,
          req.valid.params.templateId,
          req.valid.body,
          clientContext(req),
        ),
      );
    },
  );

  scoped.post(
    '/caption-templates/:templateId/use',
    compose,
    validate({ params }),
    async (req, res) => {
      res.json(await templates.markUsed(req.workspace, req.valid.params.templateId));
    },
  );

  scoped.delete(
    '/caption-templates/:templateId',
    compose,
    validate({ params }),
    async (req, res) => {
      await templates.deleteTemplate(
        req.workspace,
        req.membership,
        req.user,
        req.valid.params.templateId,
        clientContext(req),
      );
      res.status(204).end();
    },
  );
}
