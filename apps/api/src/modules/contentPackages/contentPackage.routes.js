import { z } from 'zod';
import {
  PERMISSIONS,
  contentPackageInputSchema,
  contentPackageQuerySchema,
  contentPackageUpdateSchema,
  draftCommentInputSchema,
  objectIdSchema,
  reviewDecisionSchema,
  reviewRequestSchema,
} from '@socialhub/shared';
import { clientContext } from '../../middleware/requestContext.js';
import { validate } from '../../middleware/validate.js';
import { requirePermission } from '../../middleware/workspaceAccess.js';
import * as drafts from './contentPackage.service.js';
import * as comments from './draftComments.service.js';

const packageParams = z.object({ packageId: objectIdSchema });
const commentParams = z.object({ packageId: objectIdSchema, commentId: objectIdSchema });

/** Composer drafts, mounted on the workspace router (membership is already enforced). */
export function mountContentPackageRoutes(scoped) {
  const read = requirePermission(PERMISSIONS.CONTENT_READ);
  const write = requirePermission(PERMISSIONS.CONTENT_CREATE);

  scoped.get(
    '/content-packages',
    read,
    validate({ query: contentPackageQuerySchema }),
    async (req, res) => {
      res.json(await drafts.listDrafts(req.workspace, req.membership, req.valid.query));
    },
  );

  scoped.post(
    '/content-packages',
    write,
    validate({ body: contentPackageInputSchema }),
    async (req, res) => {
      res
        .status(201)
        .json(
          await drafts.createDraft(
            req.workspace,
            req.membership,
            req.user,
            req.valid.body,
            clientContext(req),
          ),
        );
    },
  );

  scoped.get(
    '/content-packages/:packageId',
    read,
    validate({ params: packageParams }),
    async (req, res) => {
      res.json(await drafts.getDraft(req.workspace, req.membership, req.valid.params.packageId));
    },
  );

  scoped.patch(
    '/content-packages/:packageId',
    write,
    validate({ params: packageParams, body: contentPackageUpdateSchema }),
    async (req, res) => {
      res.json(
        await drafts.updateDraft(
          req.workspace,
          req.membership,
          req.user,
          req.valid.params.packageId,
          req.valid.body,
          clientContext(req),
        ),
      );
    },
  );

  // Approval: send for review (anyone who writes drafts), withdraw it, and decide on it (only
  // people who may publish in this workspace, so never an editor when approval is required).
  scoped.post(
    '/content-packages/:packageId/review',
    write,
    validate({ params: packageParams, body: reviewRequestSchema }),
    async (req, res) => {
      res.json(
        await drafts.requestReview(
          req.workspace,
          req.membership,
          req.user,
          req.valid.params.packageId,
          req.valid.body,
          clientContext(req),
        ),
      );
    },
  );

  scoped.delete(
    '/content-packages/:packageId/review',
    write,
    validate({ params: packageParams }),
    async (req, res) => {
      res.json(
        await drafts.withdrawReview(
          req.workspace,
          req.membership,
          req.user,
          req.valid.params.packageId,
          clientContext(req),
        ),
      );
    },
  );

  scoped.post(
    '/content-packages/:packageId/review/decision',
    requirePermission(PERMISSIONS.CONTENT_PUBLISH),
    validate({ params: packageParams, body: reviewDecisionSchema }),
    async (req, res) => {
      res.json(
        await drafts.decideReview(
          req.workspace,
          req.membership,
          req.user,
          req.valid.params.packageId,
          req.valid.body,
          clientContext(req),
        ),
      );
    },
  );

  scoped.delete(
    '/content-packages/:packageId',
    write,
    validate({ params: packageParams }),
    async (req, res) => {
      await drafts.deleteDraft(
        req.workspace,
        req.membership,
        req.user,
        req.valid.params.packageId,
        clientContext(req),
      );
      res.status(204).end();
    },
  );

  /* ------------------------------------------------------------ comments */

  scoped.get(
    '/content-packages/:packageId/comments',
    read,
    validate({ params: packageParams }),
    async (req, res) => {
      res.json(
        await comments.listComments(
          req.workspace,
          req.membership,
          req.user,
          req.valid.params.packageId,
        ),
      );
    },
  );

  scoped.post(
    '/content-packages/:packageId/comments',
    write,
    validate({ params: packageParams, body: draftCommentInputSchema }),
    async (req, res) => {
      res
        .status(201)
        .json(
          await comments.addComment(
            req.workspace,
            req.membership,
            req.user,
            req.valid.params.packageId,
            req.valid.body,
          ),
        );
    },
  );

  scoped.delete(
    '/content-packages/:packageId/comments/:commentId',
    write,
    validate({ params: commentParams }),
    async (req, res) => {
      await comments.deleteComment(
        req.workspace,
        req.membership,
        req.user,
        req.valid.params.packageId,
        req.valid.params.commentId,
      );
      res.status(204).end();
    },
  );
}
