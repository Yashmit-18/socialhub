import { z } from 'zod';
import {
  PERMISSIONS,
  hashtagSetSchema,
  hashtagSetUpdateSchema,
  objectIdSchema,
} from '@socialhub/shared';
import { validate } from '../../middleware/validate.js';
import { requirePermission } from '../../middleware/workspaceAccess.js';
import * as sets from './hashtagSet.service.js';

const params = z.object({ setId: objectIdSchema });

/** Hashtag sets, mounted on the workspace router. Part of composing: content:create. */
export function mountHashtagSetRoutes(scoped) {
  const compose = requirePermission(PERMISSIONS.CONTENT_CREATE);

  scoped.get('/hashtag-sets', compose, async (req, res) => {
    res.json(await sets.listSets(req.workspace, req.membership, req.user));
  });

  scoped.post('/hashtag-sets', compose, validate({ body: hashtagSetSchema }), async (req, res) => {
    res
      .status(201)
      .json(await sets.createSet(req.workspace, req.membership, req.user, req.valid.body));
  });

  scoped.patch(
    '/hashtag-sets/:setId',
    compose,
    validate({ params, body: hashtagSetUpdateSchema }),
    async (req, res) => {
      res.json(
        await sets.updateSet(
          req.workspace,
          req.membership,
          req.user,
          req.valid.params.setId,
          req.valid.body,
        ),
      );
    },
  );

  scoped.post('/hashtag-sets/:setId/use', compose, validate({ params }), async (req, res) => {
    res.json(await sets.markUsed(req.workspace, req.valid.params.setId));
  });

  scoped.delete('/hashtag-sets/:setId', compose, validate({ params }), async (req, res) => {
    await sets.deleteSet(req.workspace, req.membership, req.user, req.valid.params.setId);
    res.status(204).end();
  });
}
