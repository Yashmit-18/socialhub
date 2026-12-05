import { PERMISSIONS } from '@socialhub/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { keys } from '../../lib/queries.js';

/**
 * "Editors need approval": owners and admins switch it on or off. Everyone sees whether it is
 * on, so editors know why they send posts for review instead of publishing them.
 */
export function ApprovalSetting() {
  const { workspace, can } = useWorkspace();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const canChange = can(PERMISSIONS.WORKSPACE_UPDATE);
  const on = Boolean(workspace.approvalRequired);

  const change = async (next) => {
    setSaving(true);
    try {
      await api.patch(`/workspaces/${workspace.id}`, { approvalRequired: next });
      await queryClient.invalidateQueries({ queryKey: keys.workspaces });
      await queryClient.invalidateQueries({ queryKey: ['workspace', workspace.id] });
      toast.success(next ? 'Editors now send their posts for review' : 'Editors can publish again');
    } catch (err) {
      toast.error('The setting was not changed', { description: err?.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card aria-labelledby="approval-setting">
      <CardHeader
        icon={ClipboardCheck}
        titleId="approval-setting"
        title="Approval"
        description="Check posts before they go out."
      />
      <div className="mt-4 border-t border-slate-100 px-5 py-4 sm:px-6 dark:border-white/5">
        <label
          className={
            canChange
              ? 'flex cursor-pointer items-start gap-3 text-sm'
              : 'flex items-start gap-3 text-sm'
          }
        >
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 checkbox"
            checked={on}
            disabled={!canChange || saving}
            onChange={(e) => change(e.target.checked)}
          />
          <span className="min-w-0">
            <span className="block font-medium text-slate-900 dark:text-white">
              Editors need approval before posting
            </span>
            <span className="mt-0.5 block text-muted">
              Editors send their posts for review instead of publishing them. An owner or admin
              approves and publishes each one, or asks for changes. Posts that are already scheduled
              still go out.
            </span>
            {!canChange && (
              <span className="mt-1 block text-xs text-muted">
                Only owners and admins can change this.
              </span>
            )}
          </span>
        </label>
      </div>
    </Card>
  );
}
