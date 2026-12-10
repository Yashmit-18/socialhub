import { PERMISSIONS } from '@socialhub/shared';
import { ClipboardList } from 'lucide-react';
import { Link } from 'react-router';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { useSetupChecklist } from './api.js';

/** On the Overview, for owners and admins: a link to the checklist while something needs fixing. */
export function SetupReminder() {
  const { workspace, can } = useWorkspace();
  const allowed = can(PERMISSIONS.WORKSPACE_UPDATE);
  const checklist = useSetupChecklist(workspace.id, { enabled: allowed });
  const problems = checklist.data?.counts.ERROR ?? 0;
  if (!allowed || problems === 0) return null;
  return (
    <Link
      to={`/w/${workspace.slug}/setup`}
      className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100 dark:border-amber-400/25 dark:bg-amber-500/10 dark:text-amber-100 dark:hover:bg-amber-500/15"
    >
      <ClipboardList className="h-5 w-5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="font-semibold">
          {problems} {problems === 1 ? 'thing stops' : 'things stop'} SocialHub from running by
          itself.
        </span>{' '}
        Open the setup checklist to see what to do.
      </span>
      <span aria-hidden="true">→</span>
    </Link>
  );
}
