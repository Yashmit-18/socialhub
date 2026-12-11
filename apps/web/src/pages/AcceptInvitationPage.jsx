import { ROLE_DESCRIPTIONS, ROLE_LABELS } from '@socialhub/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, MailOpen } from 'lucide-react';
import { useParams, useNavigate } from 'react-router';
import { RoleBadge } from '../components/ui/Badge.jsx';
import { Button, ButtonLink } from '../components/ui/Button.jsx';
import { Callout } from '../components/ui/Callout.jsx';
import { CenteredShell } from '../components/ui/CenteredShell.jsx';
import { FormError } from '../components/ui/Field.jsx';
import { PageLoader } from '../components/ui/Feedback.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { request } from '../lib/api.js';
import { keys } from '../lib/queries.js';
import { formatDate } from '../lib/utils.js';

export default function AcceptInvitationPage() {
  const { token } = useParams();
  const { status, user, signOut } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const here = `/invite/${encodeURIComponent(token)}`;

  const preview = useQuery({
    queryKey: ['invitation', token],
    queryFn: () =>
      request(`/invitations/${encodeURIComponent(token)}`, { auth: false }).then(
        (d) => d.invitation,
      ),
    retry: false,
  });

  const accept = useMutation({
    mutationFn: () =>
      request(`/invitations/${encodeURIComponent(token)}/accept`, { method: 'POST' }),
    onSuccess: async ({ workspace }) => {
      await queryClient.invalidateQueries({ queryKey: keys.workspaces });
      navigate(`/w/${workspace.slug}`, { replace: true });
    },
  });

  if (preview.isPending || status === 'loading') return <PageLoader fullScreen />;

  if (preview.error) {
    return (
      <CenteredShell>
        <div className="text-center">
          <div className="mx-auto flex h-12 w-12 animate-pop-in items-center justify-center rounded-2xl bg-amber-50 text-amber-600 ring-1 ring-amber-500/15 ring-inset dark:bg-amber-500/10 dark:text-amber-400">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="mt-5 text-2xl font-semibold tracking-tight">
            This invitation link is not valid
          </h1>
          <p className="mt-2 text-sm text-muted">
            It may have been revoked or replaced by a newer invitation. Ask the person who invited
            you for a new link.
          </p>
          <ButtonLink to="/" variant="secondary" className="mt-6">
            Go to SocialHub
          </ButtonLink>
        </div>
      </CenteredShell>
    );
  }

  const invitation = preview.data;
  const usable = invitation.status === 'PENDING';
  const emailMatches = user?.email === invitation.email;
  const qs = `redirect=${encodeURIComponent(here)}&email=${encodeURIComponent(invitation.email)}`;

  return (
    <CenteredShell>
      <div className="flex h-12 w-12 animate-pop-in items-center justify-center rounded-2xl bg-gradient-to-br from-brand-700 to-brand-950 text-gold-300 dark:from-brand-600 dark:to-brand-900 shadow-lg shadow-brand-950/25 ring-1 ring-gold-300/30 ring-inset">
        <MailOpen className="h-6 w-6" aria-hidden="true" />
      </div>
      <h1 className="mt-5 text-2xl font-semibold tracking-tight break-words">
        Join {invitation.workspace.name}
      </h1>
      <p className="mt-2 text-sm text-muted">
        {invitation.invitedBy?.name ?? 'A teammate'} invited{' '}
        <strong className="break-words text-slate-700 dark:text-slate-200">
          {invitation.email}
        </strong>{' '}
        to collaborate on SocialHub.
      </p>

      <div className="mt-6 rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-white/10 dark:bg-white/[0.03]">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Your role</span>
          <RoleBadge role={invitation.role} />
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          {ROLE_DESCRIPTIONS[invitation.role]}
        </p>
      </div>

      <div className="mt-6 space-y-3">
        {!usable ? (
          // Not an error the person made: a calm note with what to do next.
          <Callout tone="warning" role="status">
            {`This invitation is ${invitation.status.toLowerCase()}. Ask for a new one.`}
          </Callout>
        ) : status === 'guest' ? (
          <>
            <ButtonLink to={`/register?${qs}`} size="lg" className="w-full">
              Create account to accept
            </ButtonLink>
            <ButtonLink to={`/login?${qs}`} variant="secondary" size="lg" className="w-full">
              I already have an account
            </ButtonLink>
          </>
        ) : emailMatches ? (
          <>
            <FormError message={accept.error?.message} />
            <Button
              size="lg"
              className="w-full"
              loading={accept.isPending}
              onClick={() => accept.mutate()}
            >
              Accept and join as {ROLE_LABELS[invitation.role]}
            </Button>
          </>
        ) : (
          <>
            <Callout tone="neutral" role="status">
              {`You're signed in as ${user.email}, but this invitation is for ${invitation.email}.`}
            </Callout>
            <Button
              variant="secondary"
              size="lg"
              className="w-full"
              onClick={async () => {
                await signOut();
                navigate(`/login?${qs}`);
              }}
            >
              Sign in with {invitation.email}
            </Button>
          </>
        )}
        {usable && (
          <p className="text-center text-xs text-muted">
            Expires {formatDate(invitation.expiresAt)}
          </p>
        )}
      </div>
    </CenteredShell>
  );
}
