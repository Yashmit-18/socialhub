import { Router } from 'express';
import { z } from 'zod';
import {
  PERMISSIONS,
  clientFeedbackSchema,
  clientReviewTokenSchema,
  createClientReviewLinkSchema,
  objectIdSchema,
} from '@socialhub/shared';
import { clientContext } from '../../middleware/requestContext.js';
import { validate } from '../../middleware/validate.js';
import { requirePermission } from '../../middleware/workspaceAccess.js';
import * as review from './clientReview.service.js';

/** Making and switching off client review links (mounted on the workspace router). */
export function mountClientReviewRoutes(scoped) {
  const publish = requirePermission(PERMISSIONS.CONTENT_PUBLISH);
  const read = requirePermission(PERMISSIONS.CONTENT_READ);

  scoped.post(
    '/client-review-links',
    publish,
    validate({ body: createClientReviewLinkSchema }),
    async (req, res) => {
      res
        .status(201)
        .json(
          await review.createLink(
            req.workspace,
            req.membership,
            req.user,
            req.valid.body,
            clientContext(req),
          ),
        );
    },
  );

  scoped.get('/client-review-links', publish, async (req, res) => {
    res.json(await review.listLinks(req.workspace));
  });

  scoped.delete(
    '/client-review-links/:linkId',
    publish,
    validate({ params: z.object({ linkId: objectIdSchema }) }),
    async (req, res) => {
      res.json(
        await review.revokeLink(
          req.workspace,
          req.user,
          req.valid.params.linkId,
          clientContext(req),
        ),
      );
    },
  );

  scoped.get(
    '/publish-jobs/:jobId/client-feedback',
    read,
    validate({ params: z.object({ jobId: objectIdSchema }) }),
    async (req, res) => {
      res.json(await review.jobFeedback(req.workspace, req.membership, req.valid.params.jobId));
    },
  );
}

/**
 * The client's side (no SocialHub session): the token in the URL is the only key. Wrong,
 * expired and revoked tokens all answer the same 404.
 */
export function clientReviewPublicRouter({ limiter }) {
  const router = Router();
  const params = validate({ params: z.object({ token: clientReviewTokenSchema }) });
  router.get('/:token', limiter, params, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await review.publicView(req.valid.params.token));
  });
  router.post(
    '/:token/feedback',
    limiter,
    params,
    validate({ body: clientFeedbackSchema }),
    async (req, res) => {
      res.status(201).json(await review.submitFeedback(req.valid.params.token, req.valid.body));
    },
  );
  return router;
}
