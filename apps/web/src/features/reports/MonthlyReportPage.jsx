import { PERMISSIONS } from '@socialhub/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ExternalLink, FileText, Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { BarChart } from '../../components/charts/BarChart.jsx';
import { ChartFrame } from '../../components/charts/ChartFrame.jsx';
import { PageHeader } from '../../components/layout/AppShell.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { Card } from '../../components/ui/Card.jsx';
import { ErrorState, RestrictedState, Skeleton } from '../../components/ui/Feedback.jsx';
import { Select } from '../../components/ui/Field.jsx';
import { TBody, THead, Table, Td, Th, Tr } from '../../components/ui/Table.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { DayTable } from '../analytics/parts.jsx';
import { formatDay, formatNumber } from '../analytics/format.js';
import {
  WEEKDAYS,
  addMonths,
  comparedText,
  daysOf,
  failureReason,
  isMonth,
  monthLabel,
  monthOf,
  onTimePercent,
  plural,
  reportDateTime,
} from './report.js';

const SERIES = [{ key: 'published', label: 'Posts published', role: 'real' }];

function useMonthlyReport(workspaceId, month, accountId) {
  return useQuery({
    queryKey: ['workspace', workspaceId, 'analytics', 'monthly-report', month, accountId ?? ''],
    queryFn: () =>
      api.get(`/workspaces/${workspaceId}/analytics/monthly-report`, {
        query: { month, ...(accountId ? { accountId } : {}) },
      }),
    placeholderData: keepPreviousData,
  });
}

/**
 * Printing uses the light colours (dark text on white paper), whatever the theme on screen:
 * the dark class is taken off while the page prints and put back after.
 */
function usePrintInLight() {
  useEffect(() => {
    const root = document.documentElement;
    let wasDark = false;
    const before = () => {
      wasDark = root.classList.contains('dark');
      root.classList.remove('dark');
    };
    const after = () => {
      if (wasDark) root.classList.add('dark');
      wasDark = false;
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
      after();
    };
  }, []);
}

function Tile({ label, value, hint }) {
  return (
    <div className="rounded-xl border border-slate-200 p-4 break-inside-avoid dark:border-white/10">
      <p className="text-xs font-medium tracking-wide text-slate-600 uppercase dark:text-slate-400">
        {label}
      </p>
      <p className="mt-1 text-3xl font-semibold text-slate-900 tabular-nums dark:text-white">
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

function Section({ title, children }) {
  return (
    <section className="mt-8 break-inside-avoid-page">
      <h2 className="mb-3 text-base font-semibold text-slate-900 dark:text-white">{title}</h2>
      {children}
    </section>
  );
}

function DayChart({ report }) {
  const [table, setTable] = useState(false);
  const points = daysOf(report.month, report.byDay.length).map((day, i) => ({
    day,
    published: report.byDay[i],
  }));
  const name = `Posts published per day in ${monthLabel(report.month)}`;
  return (
    <ChartFrame
      title="Posts published per day"
      table={table}
      onToggleTable={() => setTable((v) => !v)}
      className="print:[&_button]:hidden"
    >
      {table ? (
        <DayTable
          caption={name}
          columns={['Day', 'Posts published']}
          rows={points
            .filter((p) => p.published > 0)
            .map((p) => ({ key: p.day, cells: [formatDay(p.day), formatNumber(p.published)] }))}
        />
      ) : (
        <BarChart points={points} series={SERIES} label={name} height={200} />
      )}
    </ChartFrame>
  );
}

/** Posts per weekday, Monday first: a bar with its number on each row. */
function Weekdays({ counts }) {
  const most = Math.max(1, ...counts);
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">Posts published per weekday</caption>
      <tbody>
        {WEEKDAYS.map((day, i) => (
          <tr key={day}>
            <th
              scope="row"
              className="w-28 py-1 pr-3 text-left font-normal text-slate-700 dark:text-slate-300"
            >
              {day}
            </th>
            <td className="py-1">
              <div className="h-2.5 rounded-full bg-slate-100 dark:bg-white/5">
                <div
                  className="h-2.5 rounded-full bg-brand-600 print:[print-color-adjust:exact] dark:bg-brand-500"
                  style={{ width: `${(counts[i] / most) * 100}%` }}
                />
              </div>
            </td>
            <td className="w-10 py-1 pl-3 text-right text-slate-900 tabular-nums dark:text-white">
              {counts[i]}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ReportSheet({ report, workspace, accountName }) {
  const { totals } = report;
  const percent = onTimePercent(totals);
  const logo = workspace.brandKit?.logo;
  const total = totals.published + totals.simulated;
  return (
    <Card className="p-6 sm:p-10 print:p-0 print:shadow-none print:ring-0">
      <header className="flex items-start justify-between gap-6 border-b border-slate-200 pb-6 dark:border-white/10">
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
            {workspace.name}
            {accountName ? ` · ${accountName}` : ''}
          </p>
          <h2 className="mt-1 text-2xl font-semibold text-slate-900 dark:text-white">
            Social media report: {monthLabel(report.month)}
          </h2>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            {report.complete
              ? `Prepared ${new Date(report.generatedAt).toLocaleDateString()}`
              : `Month in progress: figures up to ${new Date(report.generatedAt).toLocaleDateString()}`}
          </p>
        </div>
        {logo && (
          <img src={logo} alt={`${workspace.name} logo`} className="h-14 max-w-40 object-contain" />
        )}
      </header>

      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4 print:grid-cols-4">
        <Tile
          label="Posts published"
          value={formatNumber(totals.published)}
          hint={comparedText(totals.published, report.previous.published, report.previous.month)}
        />
        <Tile
          label="Pages posted on"
          value={formatNumber(totals.pages)}
          hint={`of ${report.accounts.length}`}
        />
        <Tile
          label="On time"
          value={percent === null ? '–' : `${percent}%`}
          hint={
            totals.scheduled
              ? `${totals.onTime} of ${plural(totals.scheduled, 'scheduled post')} within ${report.onTimeMinutes} minutes`
              : 'No scheduled posts this month'
          }
        />
        <Tile
          label="Failed"
          value={formatNumber(totals.failed)}
          hint={totals.failed ? 'Listed below' : 'None'}
        />
      </div>

      {totals.simulated > 0 && (
        <Callout tone="violet" size="sm" className="mt-4">
          {plural(totals.simulated, 'practice post')} (simulated){' '}
          {totals.simulated === 1 ? 'is' : 'are'} listed but not counted:{' '}
          {totals.simulated === 1 ? 'it was' : 'they were'} not posted to Facebook.
        </Callout>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_16rem] print:grid-cols-[minmax(0,1fr)_14rem]">
        <DayChart report={report} />
        <figure className="break-inside-avoid">
          <figcaption className="mb-3 text-sm font-medium text-slate-900 dark:text-white">
            Busiest days
          </figcaption>
          <Weekdays counts={report.byWeekday} />
        </figure>
      </div>

      <Section title="Per Page">
        <Table caption="Posts per Page">
          <THead>
            <Th>Page</Th>
            <Th align="right">Published</Th>
            <Th align="right">Failed</Th>
            <Th align="right">Last post</Th>
          </THead>
          <TBody>
            {report.accounts.map((a) => (
              <Tr key={a.id}>
                <Td header>{a.name}</Td>
                <Td numeric>{a.published}</Td>
                <Td numeric>{a.failed}</Td>
                <Td align="right" className="whitespace-nowrap">
                  {a.lastPublishedAt ? reportDateTime(a.lastPublishedAt, report.timeZone) : '–'}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </Section>

      <Section title={`Posts (${total})`}>
        {report.posts.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Nothing was published in {monthLabel(report.month)}.
          </p>
        ) : (
          <>
            <Table caption="Posts published this month">
              <THead>
                <Th>When</Th>
                <Th>Page</Th>
                <Th>Post</Th>
                <Th align="right" className="print:hidden">
                  Link
                </Th>
              </THead>
              <TBody>
                {report.posts.map((p) => (
                  <Tr key={p.id}>
                    <Td className="whitespace-nowrap">
                      {reportDateTime(p.publishedAt, report.timeZone)}
                    </Td>
                    <Td className="whitespace-nowrap">{p.account.name}</Td>
                    <Td className="min-w-48">
                      <span className="line-clamp-2">
                        {p.captionPreview || 'Photo or video only'}
                      </span>
                      {p.simulated && <Badge tone="violet">Practice</Badge>}
                      {p.deleted && <Badge>Deleted later</Badge>}
                    </Td>
                    <Td align="right" className="print:hidden">
                      {p.url && (
                        <a
                          href={p.url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`View on Facebook: ${p.account.name}, ${reportDateTime(p.publishedAt, report.timeZone)}`}
                          className="inline-flex items-center gap-1 text-brand-700 hover:underline dark:text-brand-300"
                        >
                          View
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      )}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            {report.postsShown < total && (
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
                The first {report.postsShown} of {total} posts are listed.
              </p>
            )}
          </>
        )}
      </Section>

      {report.failures.length > 0 && (
        <Section title="Needs attention">
          <Table caption="Posts that failed this month">
            <THead>
              <Th>When</Th>
              <Th>Page</Th>
              <Th>Post</Th>
              <Th>Reason</Th>
            </THead>
            <TBody>
              {report.failures.map((f) => (
                <Tr key={f.id}>
                  <Td className="whitespace-nowrap">{reportDateTime(f.at, report.timeZone)}</Td>
                  <Td className="whitespace-nowrap">{f.account.name}</Td>
                  <Td className="min-w-48">
                    <span className="line-clamp-2">
                      {f.captionPreview || 'Photo or video only'}
                    </span>
                    {f.simulated && <Badge tone="violet">Practice</Badge>}
                  </Td>
                  <Td>{failureReason(f.errorCode)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Section>
      )}

      {(report.next || report.plannedThisMonth) && (
        <Section title="Coming up">
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-300">
            {report.plannedThisMonth > 0 && (
              <li>{plural(report.plannedThisMonth, 'more post')} planned before the month ends.</li>
            )}
            {report.next && (
              <li>
                {plural(report.next.planned, 'post')} planned for{' '}
                {monthLabel(report.next.month, { short: true })}.
              </li>
            )}
          </ul>
        </Section>
      )}

      <footer className="mt-10 border-t border-slate-200 pt-4 text-xs text-slate-600 dark:border-white/10 dark:text-slate-400">
        From SocialHub’s publishing records. Likes, comments and reach are not included. Times are
        in {report.timeZone}.
      </footer>
    </Card>
  );
}

/**
 * Monthly report: one calendar month on one page, to print or save as a PDF and send to a
 * client. Built from SocialHub's own publishing records (GET /analytics/monthly-report).
 */
export default function MonthlyReportPage() {
  const { workspace, can } = useWorkspace();
  const [params, setParams] = useSearchParams();
  usePrintInLight();
  const thisMonth = monthOf(new Date(), workspace.timezone);
  const asked = params.get('month');
  const month = isMonth(asked) && asked <= thisMonth ? asked : thisMonth;
  const accountId = params.get('page') || null;
  const allowed = can(PERMISSIONS.ANALYTICS_READ);
  // All Pages (the list for the Page choice) and, when one is chosen, that Page alone.
  const all = useMonthlyReport(workspace.id, month, null);
  const one = useMonthlyReport(workspace.id, month, accountId);
  const shown = accountId ? one : all;

  const go = (next) =>
    setParams((current) => {
      const copy = new URLSearchParams(current);
      Object.entries(next).forEach(([k, v]) => (v ? copy.set(k, v) : copy.delete(k)));
      return copy;
    });

  if (!allowed) {
    return (
      <RestrictedState
        title="Monthly report"
        description="Your role cannot see analytics in this workspace."
      />
    );
  }

  const pages = all.data?.accounts ?? [];
  const accountName = accountId ? pages.find((a) => a.id === accountId)?.name : null;
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Monthly report"
          icon={FileText}
          description="A month of posts on one page: print it or save it as a PDF to send to a client."
          actions={
            <Button onClick={() => window.print()} disabled={!shown.data}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print or save as PDF
            </Button>
          }
        />
        <div className="mb-5 flex flex-wrap items-end gap-3">
          <div className="flex items-center gap-1">
            <Button
              variant="secondary"
              size="icon"
              aria-label="Previous month"
              onClick={() => go({ month: addMonths(month, -1) })}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <p
              className="min-w-36 text-center text-sm font-medium text-slate-900 dark:text-white"
              aria-live="polite"
            >
              {monthLabel(month)}
            </p>
            <Button
              variant="secondary"
              size="icon"
              aria-label="Next month"
              disabled={month >= thisMonth}
              onClick={() => go({ month: addMonths(month, 1) })}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
          {pages.length > 1 && (
            <Select
              label="Page"
              className="w-60"
              value={accountId ?? ''}
              onChange={(e) => go({ page: e.target.value })}
            >
              <option value="">All Pages</option>
              {pages.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          )}
        </div>
      </div>

      {shown.error ? (
        <ErrorState error={shown.error} onRetry={() => shown.refetch()} />
      ) : !shown.data ? (
        <Skeleton className="h-[32rem] rounded-2xl" />
      ) : (
        <ReportSheet report={shown.data} workspace={workspace} accountName={accountName} />
      )}
    </>
  );
}
