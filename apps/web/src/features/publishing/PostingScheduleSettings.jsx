import { PERMISSIONS } from '@socialhub/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardBody, CardFooter, CardHeader } from '../../components/ui/Card.jsx';
import { FormError } from '../../components/ui/Field.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { keys } from '../../lib/queries.js';
import { cn } from '../../lib/utils.js';
import { WEEKDAY_NAMES, WEEKDAY_SHORT } from './postingSlots.js';

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS_ONLY = [0, 1, 2, 3, 4];
let nextKey = 0;
const row = (time, days) => ({ key: `row-${(nextKey += 1)}`, time, days });

/** Slots grouped by time: one row per time with the days it is used on. */
function rowsFrom(slots) {
  const byTime = new Map();
  for (const slot of slots ?? []) {
    byTime.set(slot.time, [...(byTime.get(slot.time) ?? []), slot.weekday]);
  }
  return [...byTime.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([time, days]) => row(time, days.sort()));
}

/** Rows back to slots, without duplicates: rows without a time or a day are left out. */
function slotsFrom(rows) {
  const unique = new Map();
  for (const r of rows) {
    if (!/^\d{2}:\d{2}$/.test(r.time)) continue;
    for (const weekday of r.days) unique.set(`${weekday}-${r.time}`, { weekday, time: r.time });
  }
  return [...unique.values()].sort((a, b) => a.weekday - b.weekday || a.time.localeCompare(b.time));
}

const sameSlots = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function DayToggle({ day, on, onToggle, disabled }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={WEEKDAY_NAMES[day]}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'h-8 min-w-10 rounded-lg border px-2 text-xs font-medium transition',
        on
          ? 'border-brand-500 bg-brand-600 text-white dark:border-brand-400 dark:bg-brand-500'
          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300',
        disabled && 'cursor-default opacity-70',
      )}
    >
      {WEEKDAY_SHORT[day]}
    </button>
  );
}

/**
 * Settings › Posting schedule: the workspace's weekly posting times. Owners and admins change
 * them; everyone else sees them. They only fill in the schedule when someone picks "Next free
 * posting time" while scheduling a post: nothing is published because of them.
 */
export function PostingScheduleSettings() {
  const { workspace, can } = useWorkspace();
  const editable = can(PERMISSIONS.WORKSPACE_UPDATE);
  const queryClient = useQueryClient();
  const saved = workspace.postingSlots ?? [];
  const [rows, setRows] = useState(() => rowsFrom(saved));
  const [savedFor, setSavedFor] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  // Saved somewhere else (another tab, another admin): show what is saved now.
  if (!sameSlots(savedFor, saved)) {
    setSavedFor(saved);
    setRows(rowsFrom(saved));
  }

  const slots = slotsFrom(rows);
  const dirty = !sameSlots(slots, saved);
  const update = (key, patch) => {
    setError(null);
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  const toggleDay = (r, day) =>
    update(r.key, {
      days: r.days.includes(day) ? r.days.filter((d) => d !== day) : [...r.days, day].sort(),
    });

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await api.patch(`/workspaces/${workspace.id}`, { postingSlots: slots });
      await queryClient.invalidateQueries({ queryKey: keys.workspaces });
      toast.success(slots.length ? 'Posting schedule saved' : 'Posting schedule cleared');
    } catch (err) {
      setError(err.message || 'The posting schedule could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader
        icon={CalendarCheck}
        title="Posting schedule"
        description="Your usual posting times each week. When you schedule a post, “Next free posting time” picks the first one that is still free."
      />
      <CardBody className="space-y-4">
        <FormError message={error} />
        {rows.length === 0 ? (
          <p className="text-sm text-muted">
            No posting times yet.
            {editable ? ' Add the times you like to post, for example weekdays at 10:00.' : ''}
          </p>
        ) : (
          <ul className="space-y-3" aria-label="Posting times">
            {rows.map((r) => (
              <li
                key={r.key}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 p-3 dark:border-white/10"
              >
                <input
                  type="time"
                  aria-label="Posting time"
                  value={r.time}
                  disabled={!editable}
                  onChange={(e) => update(r.key, { time: e.target.value })}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-900 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                />
                <div className="flex flex-wrap gap-1" role="group" aria-label={`Days at ${r.time}`}>
                  {ALL_DAYS.map((day) => (
                    <DayToggle
                      key={day}
                      day={day}
                      on={r.days.includes(day)}
                      disabled={!editable}
                      onToggle={() => toggleDay(r, day)}
                    />
                  ))}
                </div>
                {editable && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="ml-auto"
                    aria-label={`Remove ${r.time || 'this time'}`}
                    onClick={() => setRows((current) => current.filter((x) => x.key !== r.key))}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                )}
                {r.days.length === 0 && (
                  <p className="w-full text-xs text-amber-700 dark:text-amber-300">
                    Pick at least one day, or this time is not saved.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {editable && (
          <Button
            variant="secondary"
            size="sm"
            disabled={rows.length >= 8}
            onClick={() =>
              setRows((current) => [
                ...current,
                row(current.length ? '18:00' : '10:00', [...WEEKDAYS_ONLY]),
              ])
            }
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add a time
          </Button>
        )}
        <p className="text-xs text-muted">
          Times are in the workspace time zone ({workspace.timezone.replaceAll('_', ' ')}). Nothing
          is posted automatically: these times are only suggested when you schedule.
        </p>
      </CardBody>
      {editable && (
        <CardFooter>
          <Button
            variant={dirty ? 'primary' : 'secondary'}
            loading={saving}
            disabled={!dirty}
            onClick={save}
          >
            Save posting schedule
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}
