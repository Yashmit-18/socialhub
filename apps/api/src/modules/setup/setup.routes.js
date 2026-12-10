import { PERMISSIONS } from '@socialhub/shared';
import { requirePermission } from '../../middleware/workspaceAccess.js';
import { setupChecklist } from './setup.service.js';

/** The setup checklist, for owners and admins (mounted on the workspace router). */
export function mountSetupRoutes(scoped) {
  scoped.get('/setup', requirePermission(PERMISSIONS.WORKSPACE_UPDATE), async (req, res) => {
    res.json(await setupChecklist(req.workspace, req.membership, req.user));
  });
}
