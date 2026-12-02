import { PERMISSIONS, composerDefaultsSchema } from '@socialhub/shared';
import { validate } from '../../middleware/validate.js';
import { requirePermission } from '../../middleware/workspaceAccess.js';
import * as defaults from './composerDefaults.service.js';

/**
 * The caller's own composer defaults, mounted on the workspace router (membership is already
 * enforced). Only people who can create posts have a composer, so every call needs
 * content:create.
 */
export function mountComposerDefaultsRoutes(scoped) {
  const compose = requirePermission(PERMISSIONS.CONTENT_CREATE);

  scoped.get('/composer-defaults', compose, async (req, res) => {
    res.json(await defaults.getDefaults(req.workspace, req.user));
  });

  scoped.put(
    '/composer-defaults',
    compose,
    validate({ body: composerDefaultsSchema }),
    async (req, res) => {
      res.json(await defaults.saveDefaults(req.workspace, req.user, req.valid.body));
    },
  );

  scoped.delete('/composer-defaults', compose, async (req, res) => {
    await defaults.clearDefaults(req.workspace, req.user);
    res.status(204).end();
  });
}
