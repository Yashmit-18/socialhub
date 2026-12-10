import { CLIENT_REVIEW_LIMITS, CLIENT_REVIEW_PERIODS, PERMISSIONS } from '@socialhub/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Link2, UserCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { Spinner } from '../../components/ui/Feedback.jsx';
import { FormError, Input, Select } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { formatDate } from '../../lib/utils.js';
import { errorMessages } from '../publishing/labels.js';

const linksKey = (id) => ['workspace', id, 'client-review-links'];

function ClientReviewDialog({ workspaceId, onClose }) {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState('');
  const [days, setDays] = useState(14);
  const [expiresInDays, setExpires] = useState(14);
  const [made, setMade] = useState(null); // { url, link }
  const list = useQuery({
    queryKey: linksKey(workspaceId),
    queryFn: () => api.get(`/workspaces/${workspaceId}/client-review-links`),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: linksKey(workspaceId) });
  const create = useMutation({
    mutationFn: (body) => api.post(`/workspaces/${workspaceId}/client-review-links`, body),
    onSuccess: (answer) => {
      setMade(answer);
      setLabel('');
      refresh();
    },
  });
  const revoke = useMutation({
    mutationFn: (id) => api.delete(`/workspaces/${workspaceId}/client-review-links/${id}`),
    onSuccess: () => {
      toast.success('The link is switched off');
      refresh();
    },
    onError: (error) => toast.error(errorMessages(error).join(' ')),
  });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(made.url);
      toast.success('Link copied');
    } catch {
      toast.error('Copy did not work: select the link and copy it.');
    }
  };
  const links = list.data?.items ?? [];

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Client review"
      description="Send a private link to a client: they see your upcoming posts without an account, and approve each one or ask for changes. Nothing is published or changed by their answers."
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-6">
        <section className="space-y-3" aria-label="New link">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">New link</h3>
          <Input
            label="Who is it for?"
            placeholder="For example: Priya at Acme Bakery"
            maxLength={CLIENT_REVIEW_LIMITS.LABEL_MAX}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Posts scheduled in the next"
              value={String(days)}
              onChange={(e) => setDays(Number(e.target.value))}
            >
              {CLIENT_REVIEW_PERIODS.map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </Select>
            <Select
              label="The link works for"
              value={String(expiresInDays)}
              onChange={(e) => setExpires(Number(e.target.value))}
            >
              {CLIENT_REVIEW_PERIODS.map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </Select>
          </div>
          {create.error && <FormError message={errorMessages(create.error).join(' ')} />}
          <Button
            loading={create.isPending}
            disabled={!label.trim()}
            onClick={() => create.mutate({ label: label.trim(), days, expiresInDays })}
          >
            <Link2 className="h-4 w-4" aria-hidden="true" />
            Make the link
          </Button>
          {made && (
            <Callout tone="success" title={`Link for ${made.link.label}: ${made.link.posts} posts`}>
              <span className="mt-1 block break-all font-mono text-xs">{made.url}</span>
              <span className="mt-2 flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={copy}>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy link
                </Button>
                <span className="text-xs">
                  Copy it now: for safety it is not shown again. Anyone with the link can see these
                  posts.
                </span>
              </span>
            </Callout>
          )}
        </section>

        <section className="space-y-2" aria-label="Your links">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Your links</h3>
          {list.isPending ? (
            <Spinner label="Loading links" />
          ) : links.length === 0 ? (
            <p className="text-sm text-muted">No links yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-white/5 dark:border-white/10">
              {links.map((link) => (
                <li
                  key={link.id}
                  className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-sm"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-slate-900 dark:text-white">
                      {link.label}
                    </span>
                    <span className="block text-xs text-muted">
                      {link.posts} posts · {link.feedback}{' '}
                      {link.feedback === 1 ? 'answer' : 'answers'} · opened {link.views}{' '}
                      {link.views === 1 ? 'time' : 'times'} ·{' '}
                      {link.active
                        ? `works until ${formatDate(link.expiresAt)}`
                        : link.revokedAt
                          ? 'switched off'
                          : 'expired'}
                    </span>
                  </span>
                  {link.active && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={revoke.isPending && revoke.variables === link.id}
                      onClick={() => revoke.mutate(link.id)}
                    >
                      Switch off
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
}

/** "Client review" on the Posts page, for members who may publish. */
export function ClientReviewButton() {
  const { workspace, can } = useWorkspace();
  const [open, setOpen] = useState(false);
  if (!can(PERMISSIONS.CONTENT_PUBLISH)) return null;
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <UserCheck className="h-4 w-4" aria-hidden="true" />
        Client review
      </Button>
      {open && <ClientReviewDialog workspaceId={workspace.id} onClose={() => setOpen(false)} />}
    </>
  );
}

/** What clients said about one post (in the post's details). Nothing when they said nothing. */
export function ClientFeedbackList({ workspaceId, jobId }) {
  const feedback = useQuery({
    queryKey: ['workspace', workspaceId, 'client-feedback', jobId],
    queryFn: () => api.get(`/workspaces/${workspaceId}/publish-jobs/${jobId}/client-feedback`),
    enabled: Boolean(jobId),
    retry: false,
  });
  const items = feedback.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section aria-label="Client feedback">
      <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">Client feedback</h3>
      <ul className="space-y-2">
        {items.map((item) => (
          <li
            key={item.id}
            className="rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm dark:bg-white/[0.04]"
          >
            <span className="font-medium text-slate-900 dark:text-white">
              {item.decision === 'APPROVED'
                ? `${item.name} approved this post`
                : `${item.name} asked for changes`}
            </span>
            <span className="text-xs text-muted"> · {formatDate(item.createdAt)}</span>
            {item.comment && (
              <span className="mt-0.5 block whitespace-pre-wrap text-slate-700 dark:text-slate-200">
                {item.comment}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
