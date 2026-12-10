import { DEFAULT_LATE_POST_LIMIT_MINUTES, PERMISSIONS } from '@socialhub/shared';
import { useQueryClient } from '@tanstack/react-query';
import { AlarmClockOff } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { Select } from '../../components/ui/Field.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { keys } from '../../lib/queries.js';

const NEVER = 'never';
const CHOICES = [
  [30, 'More than 30 minutes late'],
  [60, 'More than 1 hour late'],
  [120, 'More than 2 hours late (recommended)'],
  [360, 'More than 6 hours late'],
  [1440, 'More than 24 hours late'],
  [NEVER, 'Never: always post it, however late'],
];

/**
 * "Late posts": a scheduled post that would go out too long after its time (for example
 * because the server was asleep) is held back, and its author is told by notification and
 * email. Owners and admins choose how late is too late; everyone sees the setting.
 */
export function LatePostSetting() {
  const { workspace, can } = useWorkspace();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const canChange = can(PERMISSIONS.WORKSPACE_UPDATE);
  const current =
    workspace.latePostLimitMinutes === undefined
      ? DEFAULT_LATE_POST_LIMIT_MINUTES
      : workspace.latePostLimitMinutes;
  const value = current === null ? NEVER : String(current);

  const change = async (next) => {
    setSaving(true);
    try {
      await api.patch(`/workspaces/${workspace.id}`, {
        latePostLimitMinutes: next === NEVER ? null : Number(next),
      });
      await queryClient.invalidateQueries({ queryKey: keys.workspaces });
      await queryClient.invalidateQueries({ queryKey: ['workspace', workspace.id] });
      toast.success(
        next === NEVER ? 'Late posts will always be posted' : 'Late posts will be held back',
      );
    } catch (err) {
      toast.error('The setting was not changed', { description: err?.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card aria-labelledby="late-post-setting">
      <CardHeader
        icon={AlarmClockOff}
        titleId="late-post-setting"
        title="Late posts"
        description="A morning post should not appear in the evening."
      />
      <div className="mt-4 space-y-2 border-t border-slate-100 px-5 py-4 sm:px-6 dark:border-white/5">
        <Select
          label="Hold back a scheduled post when it would go out"
          value={value}
          disabled={!canChange || saving}
          onChange={(e) => change(e.target.value)}
        >
          {CHOICES.map(([choice, label]) => (
            <option key={choice} value={String(choice)}>
              {label}
            </option>
          ))}
        </Select>
        <p className="text-xs text-muted">
          If SocialHub cannot send a post on time (for example, the server was asleep), it is not
          posted late. You get a notification and an email, and can post it with Retry or pick a new
          time with Post again.
        </p>
        {!canChange && (
          <p className="text-xs text-muted">Only owners and admins can change this.</p>
        )}
      </div>
    </Card>
  );
}
