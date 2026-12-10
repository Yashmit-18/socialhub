import { PERMISSIONS, WEEKLY_THEME_MAX, WEEKLY_THEME_SUGGESTIONS } from '@socialhub/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Shapes } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { keys } from '../../lib/queries.js';
import { WEEKDAY_NAMES } from './postingSlots.js';

const themesOf = (workspace) => {
  const out = Array(7).fill('');
  for (const t of workspace.weeklyThemes ?? []) out[t.weekday] = t.theme;
  return out;
};

/**
 * Weekly themes: what kind of post each weekday is for. "Plan my week" writes each day's post to
 * fit its theme. Owners and admins edit them; everyone sees them.
 */
export function WeeklyThemesCard() {
  const { workspace, can } = useWorkspace();
  const queryClient = useQueryClient();
  const listId = useId();
  const canChange = can(PERMISSIONS.WORKSPACE_UPDATE);
  const saved = themesOf(workspace);
  const [themes, setThemes] = useState(saved);
  const [saving, setSaving] = useState(false);
  const changed = themes.some((t, i) => t.trim() !== saved[i]);

  const save = async () => {
    setSaving(true);
    try {
      await api.patch(`/workspaces/${workspace.id}`, {
        weeklyThemes: themes
          .map((theme, weekday) => ({ weekday, theme: theme.trim() }))
          .filter((t) => t.theme),
      });
      await queryClient.invalidateQueries({ queryKey: keys.workspaces });
      await queryClient.invalidateQueries({ queryKey: ['workspace', workspace.id] });
      toast.success('Weekly themes saved');
    } catch (err) {
      toast.error('The themes were not saved', { description: err?.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card aria-labelledby="weekly-themes">
      <CardHeader
        icon={Shapes}
        titleId="weekly-themes"
        title="Weekly themes"
        description="What each day's post is about. Plan my week follows them."
      />
      <div className="mt-4 space-y-2 border-t border-slate-100 px-5 py-4 sm:px-6 dark:border-white/5">
        <datalist id={listId}>
          {WEEKLY_THEME_SUGGESTIONS.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <ul className="space-y-2">
          {WEEKDAY_NAMES.map((day, weekday) => (
            <li key={day} className="grid grid-cols-[6rem_1fr] items-center gap-2">
              <label
                htmlFor={`${listId}-${weekday}`}
                className="text-sm text-slate-700 dark:text-slate-200"
              >
                {day}
              </label>
              <input
                id={`${listId}-${weekday}`}
                list={listId}
                maxLength={WEEKLY_THEME_MAX}
                value={themes[weekday]}
                disabled={!canChange || saving}
                placeholder="No theme"
                onChange={(e) =>
                  setThemes((current) =>
                    current.map((t, i) => (i === weekday ? e.target.value : t)),
                  )
                }
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-400 focus:ring-4 focus:ring-brand-500/10 focus:outline-none disabled:opacity-60 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
            </li>
          ))}
        </ul>
        {canChange ? (
          <div className="flex items-center justify-between gap-2 pt-1">
            <p className="text-xs text-muted">Pick a suggestion or type your own.</p>
            <Button size="sm" disabled={!changed} loading={saving} onClick={save}>
              Save themes
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted">Only owners and admins can change these.</p>
        )}
      </div>
    </Card>
  );
}
