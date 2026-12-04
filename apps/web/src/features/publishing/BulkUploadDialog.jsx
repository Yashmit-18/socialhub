import { SOCIAL_PLATFORMS } from '@socialhub/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, FileSpreadsheet, XCircle } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { Spinner } from '../../components/ui/Feedback.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { api } from '../../lib/api.js';
import { useSocialAccounts } from '../../lib/queries.js';
import { cn } from '../../lib/utils.js';
import { normalizeAccounts } from '../composer/model/accounts.js';
import { createDraft } from '../composer/services/composerApi.js';
import { BULK_MAX_ROWS, bulkTemplate, readBulkFile } from './bulkCsv.js';
import { errorMessages, newIdempotencyKey } from './labels.js';
import { PlatformIcon } from './PublishingBadges.jsx';
import { RealPostConfirmation } from './RealPostConfirmation.jsx';
import { formatInZone } from './schedule.js';
import { publishingKeys } from './usePublishing.js';

const FILE_MAX_BYTES = 1024 * 1024;

function downloadTemplate() {
  const blob = new Blob(['\uFEFF', bulkTemplate()], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'socialhub-bulk-posts.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function RowState({ row, result }) {
  if (row.error) {
    return (
      <span className="flex items-start gap-1 text-rose-700 dark:text-rose-300">
        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {row.error}
      </span>
    );
  }
  if (result?.jobId) {
    return (
      <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Scheduled
      </span>
    );
  }
  if (result?.error) {
    return <span className="text-rose-700 dark:text-rose-300">Not scheduled: {result.error}</span>;
  }
  return <span className="text-slate-500 dark:text-slate-400">Ready</span>;
}

/**
 * Posts page › "Bulk upload": schedules many text posts to Facebook Pages from one CSV file
 * (date, time, caption per row; times in the workspace time zone). Every row is checked and
 * shown before anything is created. Then each post is saved as a draft and scheduled through
 * the same API as one post from the composer, one after the other, with its own idempotency
 * key, so trying again after a failure never creates a post twice. A real (LIVE) workspace
 * needs the same explicit real-post confirmation as the composer.
 */
export function BulkUploadDialog({ workspaceId, workspaceTimeZone, simulatedMode, onClose }) {
  const queryClient = useQueryClient();
  const accountsQuery = useSocialAccounts(workspaceId);
  const timeZone = workspaceTimeZone || 'UTC';
  const [file, setFile] = useState(null); // { name, rows, problem }
  const [accountIds, setAccountIds] = useState([]);
  const [confirmed, setConfirmed] = useState(false);
  const [results, setResults] = useState({}); // line → { draftId, key, jobId, error }
  const [sending, setSending] = useState(false);
  const busy = useRef(false);

  const pages = normalizeAccounts(accountsQuery.data ?? []).filter(
    (account) => account.platform === SOCIAL_PLATFORMS.FACEBOOK_PAGE && account.publishable,
  );
  const rows = file?.rows ?? [];
  const ready = rows.filter((row) => !row.error);
  const left = ready.filter((row) => !results[row.line]?.jobId);
  const done = ready.length - left.length;
  const started = Object.keys(results).length > 0;
  const real = !simulatedMode;
  const canSend =
    !sending && left.length > 0 && accountIds.length > 0 && (!real || confirmed) && !file?.problem;

  async function choose(event) {
    const picked = event.target.files?.[0];
    event.target.value = '';
    if (!picked) return;
    setResults({});
    setConfirmed(false);
    if (picked.size > FILE_MAX_BYTES) {
      setFile({ name: picked.name, rows: [], problem: 'The file is larger than 1 MB.' });
      return;
    }
    const text = await picked.text();
    setFile({ name: picked.name, ...readBulkFile(text, timeZone) });
  }

  const toggleAccount = (id) => {
    setConfirmed(false);
    setAccountIds((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    );
  };

  async function send() {
    if (busy.current || !canSend) return;
    busy.current = true;
    setSending(true);
    const next = { ...results };
    let failed = false;
    for (const row of left) {
      const state = { ...next[row.line], error: null };
      try {
        if (!state.draftId) {
          const { contentPackage } = await createDraft(workspaceId, {
            caption: row.caption,
            targetAccountIds: accountIds,
          });
          state.draftId = contentPackage.id;
        }
        state.key ??= newIdempotencyKey();
        const { publishJob } = await api.post(`/workspaces/${workspaceId}/publish-jobs`, {
          contentPackageId: state.draftId,
          idempotencyKey: state.key,
          socialAccountIds: accountIds,
          scheduledAt: row.scheduledAt,
          ...(real && confirmed ? { confirmRealPost: true } : {}),
        });
        state.jobId = publishJob.id;
      } catch (error) {
        state.error = errorMessages(error).join(' ');
        failed = true;
      }
      next[row.line] = state;
      setResults({ ...next });
      if (failed) break;
    }
    await queryClient.invalidateQueries({ queryKey: publishingKeys.all(workspaceId) });
    busy.current = false;
    setSending(false);
    const scheduled = ready.filter((row) => next[row.line]?.jobId).length;
    if (!failed) {
      toast.success(
        `${scheduled} ${scheduled === 1 ? 'post' : 'posts'} ${simulatedMode ? 'scheduled as simulations' : 'scheduled'}`,
        {
          description: simulatedMode ? 'Nothing will be posted to Facebook.' : undefined,
        },
      );
      onClose();
    }
  }

  const accountNames = pages.filter((p) => accountIds.includes(p.id)).map((p) => p.name);

  return (
    <Modal
      open
      onClose={sending ? undefined : onClose}
      dismissible={!sending}
      size="lg"
      title="Bulk upload"
      description={`Schedule up to ${BULK_MAX_ROWS} text posts to your Facebook Pages from one spreadsheet. ${
        simulatedMode ? 'Simulation mode: nothing will be sent to Facebook.' : ''
      }`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={sending}>
            {done > 0 ? 'Done' : 'Close'}
          </Button>
          <Button disabled={!canSend} loading={sending} onClick={send}>
            {sending
              ? `Scheduling ${Math.min(done + 1, ready.length)} of ${ready.length}`
              : done > 0
                ? `Schedule the other ${left.length}`
                : left.length > 0
                  ? `Schedule ${left.length} ${left.length === 1 ? 'post' : 'posts'}`
                  : 'Schedule posts'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">1. Your file</h3>
          <p className="text-sm text-muted">
            A CSV file with the columns <strong>date</strong>, <strong>time</strong> and{' '}
            <strong>caption</strong>, one post per row. Excel and Google Sheets can save one (File ›
            Save as or Download › CSV). Times are in the workspace time zone (
            {timeZone.replaceAll('_', ' ')}).
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label
              className={cn(
                'inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3.5 text-sm font-medium text-brand-700 hover:bg-brand-100 dark:border-brand-400/25 dark:bg-brand-500/10 dark:text-brand-200',
                sending && 'pointer-events-none opacity-60',
              )}
            >
              <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
              {file ? 'Choose another file' : 'Choose a CSV file'}
              <input
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                disabled={sending}
                onChange={choose}
                aria-label="CSV file"
              />
            </label>
            <Button variant="ghost" size="sm" onClick={downloadTemplate}>
              <Download className="h-4 w-4" aria-hidden="true" />
              Download an example
            </Button>
          </div>
          {file && <p className="text-xs text-muted">{file.name}</p>}
          {file?.problem && (
            <Callout tone="danger" role="alert">
              {file.problem}
            </Callout>
          )}
        </section>

        {rows.length > 0 && (
          <section className="space-y-2" aria-label="Posts in the file">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              2. Check the posts ({ready.length} of {rows.length} can be scheduled)
            </h3>
            {ready.length < rows.length && (
              <p className="text-sm text-amber-800 dark:text-amber-200">
                Rows with a problem are skipped. Fix them in your file and upload it again to
                include them.
              </p>
            )}
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 dark:divide-white/5 dark:border-white/10">
              {rows.map((row) => (
                <li
                  key={row.line}
                  className="grid gap-1 px-3 py-2.5 text-sm sm:grid-cols-[9rem_1fr]"
                >
                  <span className="text-xs text-muted">
                    Row {row.line}
                    {row.scheduledAt && (
                      <span className="block font-medium text-slate-800 dark:text-slate-200">
                        {formatInZone(row.scheduledAt, timeZone)}
                      </span>
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="line-clamp-2 break-words text-slate-900 dark:text-white">
                      {row.caption || '—'}
                    </span>
                    <span className="mt-0.5 block text-xs">
                      <RowState row={row} result={results[row.line]} />
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {ready.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              3. Facebook Pages
            </h3>
            {accountsQuery.isPending ? (
              <Spinner label="Loading Pages" />
            ) : pages.length === 0 ? (
              <p className="text-sm text-muted">
                No Facebook Page is ready for posting. Connect one on the Social accounts page.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {pages.map((page) => (
                  <li key={page.id}>
                    <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-white/10">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-brand-600"
                        checked={accountIds.includes(page.id)}
                        disabled={sending || started}
                        onChange={() => toggleAccount(page.id)}
                      />
                      <PlatformIcon platform={page.platform} />
                      <span className="min-w-0 truncate">{page.name}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted">
              Every post goes to each Page ticked here. Instagram needs a photo or video, so text
              posts are for Facebook Pages only.
            </p>
          </section>
        )}

        {real && left.length > 0 && accountIds.length > 0 && (
          <RealPostConfirmation
            accountNames={accountNames}
            scheduled
            postCount={left.length}
            severalText="Each row is published as its own post"
            scheduledText=" at the times in your file"
            checked={confirmed}
            disabled={sending}
            onChange={setConfirmed}
          />
        )}
        {started && !sending && left.length > 0 && done > 0 && (
          <Callout tone="warning" role="status">
            {done} of {ready.length} posts are scheduled. The rest were not: see the rows above,
            then try again. Posts already scheduled are not created twice.
          </Callout>
        )}
      </div>
    </Modal>
  );
}
