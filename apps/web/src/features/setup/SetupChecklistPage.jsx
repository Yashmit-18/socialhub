import { PERMISSIONS } from '@socialhub/shared';
import { AlertTriangle, CheckCircle2, Info, RefreshCw, ServerCog, XCircle } from 'lucide-react';
import { Link } from 'react-router';
import { PageHeader } from '../../components/layout/AppShell.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card } from '../../components/ui/Card.jsx';
import { ErrorState, RestrictedState, Spinner } from '../../components/ui/Feedback.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { cn } from '../../lib/utils.js';
import { useSetupChecklist } from './api.js';

const LOOK = {
  ERROR: {
    icon: XCircle,
    label: 'Needs fixing',
    tone: 'text-rose-600 dark:text-rose-400',
    ring: 'border-rose-200 dark:border-rose-500/30',
  },
  WARNING: {
    icon: AlertTriangle,
    label: 'Check this',
    tone: 'text-amber-600 dark:text-amber-400',
    ring: 'border-amber-200 dark:border-amber-500/30',
  },
  INFO: {
    icon: Info,
    label: 'Good to know',
    tone: 'text-sky-600 dark:text-sky-400',
    ring: 'border-slate-200 dark:border-white/10',
  },
  OK: {
    icon: CheckCircle2,
    label: 'Done',
    tone: 'text-emerald-600 dark:text-emerald-400',
    ring: 'border-slate-200 dark:border-white/10',
  },
};
const ORDER = ['ERROR', 'WARNING', 'INFO', 'OK'];

function CheckRow({ check }) {
  const look = LOOK[check.status] ?? LOOK.INFO;
  const Icon = look.icon;
  return (
    <li className={cn('flex gap-3 rounded-xl border bg-white p-4 dark:bg-white/[0.02]', look.ring)}>
      <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', look.tone)} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-slate-900 dark:text-white">
          <span className="sr-only">{look.label}: </span>
          {check.title}
        </p>
        <p className="mt-0.5 text-sm text-muted">{check.detail}</p>
        {check.action && (
          <Link
            to={check.action.to}
            className="mt-2 inline-block text-sm font-medium text-brand-700 hover:underline dark:text-brand-300"
          >
            {check.action.label} →
          </Link>
        )}
      </div>
    </li>
  );
}

/**
 * Setup checklist: everything SocialHub needs to run by itself for this workspace, each with
 * what to do. Problems first, then things to check, notes, and what is done.
 */
export default function SetupChecklistPage() {
  const { workspace, can } = useWorkspace();
  const allowed = can(PERMISSIONS.WORKSPACE_UPDATE);
  const checklist = useSetupChecklist(workspace.id, { enabled: allowed });

  if (!allowed) {
    return (
      <>
        <PageHeader title="Setup checklist" />
        <RestrictedState
          title="For owners and admins"
          description="Ask an owner or admin of this workspace to check its setup."
        />
      </>
    );
  }

  const data = checklist.data;
  const checks = data
    ? [...data.checks].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status))
    : [];
  const open = (data?.counts.ERROR ?? 0) + (data?.counts.WARNING ?? 0);

  return (
    <>
      <PageHeader
        title="Setup checklist"
        description="Everything SocialHub needs to run by itself, and what to do about anything missing."
        actions={
          <Button
            variant="secondary"
            loading={checklist.isFetching}
            onClick={() => checklist.refetch()}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Check again
          </Button>
        }
      />
      {checklist.isPending ? (
        <Spinner label="Checking your setup" />
      ) : checklist.isError ? (
        <ErrorState error={checklist.error} onRetry={() => checklist.refetch()} />
      ) : (
        <div className="space-y-5">
          <Card className="flex items-center gap-4 p-5">
            <div
              className={cn(
                'flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white',
                open === 0
                  ? 'bg-gradient-to-br from-emerald-500 to-emerald-700'
                  : 'bg-gradient-to-br from-amber-400 to-amber-600',
              )}
            >
              {open === 0 ? (
                <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-6 w-6" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-base font-semibold text-slate-900 dark:text-white">
                {open === 0
                  ? 'Everything important is set up'
                  : `${open} ${open === 1 ? 'thing needs' : 'things need'} your attention`}
              </p>
              <p className="text-sm text-muted">
                {data.counts.OK} of {data.checks.length} checks are done.
                {data.counts.ERROR > 0
                  ? ' Fix the red ones first: until then, posts cannot go out by themselves.'
                  : ''}
              </p>
            </div>
          </Card>
          <ul className="space-y-3" aria-label="Checks">
            {checks.map((check) => (
              <CheckRow key={check.id} check={check} />
            ))}
          </ul>
          {data.operator && (
            <p className="flex items-center gap-2 text-sm text-muted">
              <ServerCog className="h-4 w-4" aria-hidden="true" />
              You run this SocialHub: the server&apos;s own details (queues, storage, workers) are
              on the{' '}
              <Link
                to={data.operator.to}
                className="font-medium text-brand-700 hover:underline dark:text-brand-300"
              >
                System page of the admin console
              </Link>
              .
            </p>
          )}
        </div>
      )}
    </>
  );
}
