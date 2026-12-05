import { Image as ImageIcon, Type, Video } from 'lucide-react';
import { useId } from 'react';
import { PlatformMark } from '../../components/accounts/AccountBadges.jsx';
import { seriesRole } from '../../components/charts/palette.js';
import { Card } from '../../components/ui/Card.jsx';
import { StatTile } from '../../components/ui/StatTile.jsx';
import { TBody, THead, Table, Td, Th, Tr } from '../../components/ui/Table.jsx';
import { resolveApiLink } from '../../lib/api.js';
import { cn } from '../../lib/utils.js';
import { UNAVAILABLE } from './format.js';

/**
 * One section of the page. While newer figures load for changed filters (`fetching`), the
 * old ones stay in place, dimmed, instead of flashing back to skeletons.
 */
export function SectionCard({ label, fetching = false, className, children }) {
  return (
    <Card
      aria-label={label}
      aria-busy={fetching || undefined}
      className={cn('transition-opacity duration-200', fetching && 'opacity-60', className)}
    >
      {children}
    </Card>
  );
}

/** Headline figures in one hairline band: two across on phones, four from `lg`. */
export function HeadlineBand({ children }) {
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-slate-200/80 ring-1 ring-slate-200/80 lg:grid-cols-4 dark:bg-white/[0.08] dark:ring-white/[0.08]">
      {children}
    </div>
  );
}

/**
 * A figure in the band. `value` is already formatted; "Unavailable" is printed in the quiet
 * style, never as 0. No count-up on this page: a figure is either real or unavailable.
 */
export function Figure({ label, value, hint, emphasis }) {
  return (
    <StatTile
      variant="cell"
      className="bg-slate-50 dark:bg-surface-dark"
      label={label}
      value={value === UNAVAILABLE ? null : value}
      unknown={UNAVAILABLE}
      hint={hint}
      emphasis={emphasis}
      animate={false}
    />
  );
}

/** Secondary figures as a quiet list: label left, figure right, an optional hint under it. */
export function FactList({ facts, className }) {
  return (
    <dl className={cn('grid content-start gap-x-8', className)}>
      {facts.map((fact) => (
        <div
          key={fact.key}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-b border-slate-100 py-2.5 last:border-b-0 dark:border-white/[0.06]"
        >
          <dt className="text-sm text-slate-600 dark:text-slate-400">{fact.label}</dt>
          <dd
            className={cn(
              'text-right text-sm tabular-nums',
              fact.value === UNAVAILABLE
                ? 'text-xs text-slate-500 dark:text-slate-400'
                : 'font-semibold text-slate-900 dark:text-white',
            )}
          >
            {fact.value}
          </dd>
          {fact.hint && (
            <dd className="col-span-2 mt-0.5 text-xs leading-snug text-slate-500 dark:text-slate-400">
              {fact.hint}
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

// The header band stays visible while the rows scroll, so it needs opaque colours.
const STICKY_HEAD =
  'max-h-80 overflow-y-auto [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-[2] [&_thead_tr]:bg-[color-mix(in_oklab,var(--color-slate-50)_60%,white)] dark:[&_thead_tr]:bg-[color-mix(in_oklab,white_2%,var(--color-slate-900))]';

/**
 * The numbers behind a chart, one row per day: for screen readers and anyone who prefers a
 * table. `rows` are `{ key, cells }`; the first cell names the day, the others are numbers.
 */
export function DayTable({ caption, columns, rows }) {
  return (
    <div className="overflow-hidden rounded-xl ring-1 ring-slate-200 dark:ring-white/10">
      <Table caption={caption} className={STICKY_HEAD}>
        <THead>
          {columns.map((column, i) => (
            <Th key={column} align={i === 0 ? 'left' : 'right'}>
              {column}
            </Th>
          ))}
        </THead>
        <TBody>
          {rows.map((row) => (
            <Tr key={row.key}>
              {row.cells.map((cell, i) =>
                i === 0 ? (
                  <Td key={columns[i]} header className="py-2 whitespace-nowrap">
                    {cell}
                  </Td>
                ) : (
                  <Td key={columns[i]} numeric className="py-2">
                    {cell}
                  </Td>
                ),
              )}
            </Tr>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

/**
 * A metric's figure that is also the switch for the chart below. The button covers the tile
 * and is named by the label alone ("Reach"); the figure and its coverage describe it. The bar
 * under a selected tile has the colour of the line it draws.
 */
export function MetricTile({ label, value, hint, selected, role, onSelect, className }) {
  const id = useId();
  const unavailable = value === UNAVAILABLE;
  return (
    <div
      className={cn(
        'relative min-w-0 rounded-xl border px-4 py-3.5 transition-colors duration-150',
        selected
          ? 'border-brand-300 bg-brand-50/60 dark:border-brand-400/40 dark:bg-brand-500/10'
          : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50 dark:border-white/10 dark:hover:border-white/20 dark:hover:bg-white/[0.03]',
        className,
      )}
    >
      <p
        id={`${id}-label`}
        className="text-[13px] leading-5 font-medium text-slate-600 dark:text-slate-400"
      >
        {label}
      </p>
      <p
        id={`${id}-value`}
        className={cn(
          'mt-1 leading-8 tracking-tight break-words tabular-nums',
          unavailable
            ? 'text-base font-medium text-slate-500 dark:text-slate-400'
            : 'text-2xl font-semibold text-slate-900 dark:text-white',
        )}
      >
        {value}
      </p>
      {hint && (
        <p
          id={`${id}-hint`}
          className="mt-1 text-xs leading-snug text-slate-600 dark:text-slate-400"
        >
          {hint}
        </p>
      )}
      <span
        aria-hidden="true"
        className={cn(
          'absolute inset-x-4 bottom-0 h-0.5 rounded-full transition-opacity duration-150',
          seriesRole(role).swatch,
          selected ? 'opacity-100' : 'opacity-0',
        )}
      />
      <button
        type="button"
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-value ${id}-hint` : `${id}-value`}
        aria-pressed={selected}
        onClick={onSelect}
        className="absolute inset-0 cursor-pointer rounded-xl"
      />
    </div>
  );
}

/**
 * A post's picture (or a mark for a video, an image or plain text when there is none), with
 * the platform's mark on its corner.
 */
export function PostThumbnail({ post, className }) {
  const Fallback = post.mediaKind === 'VIDEO' ? Video : post.mediaCount > 0 ? ImageIcon : Type;
  return (
    <div className={cn('relative h-14 w-14 shrink-0', className)}>
      <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-lg bg-slate-100 ring-1 ring-slate-900/5 ring-inset dark:bg-white/[0.06] dark:ring-white/10">
        {post.thumbnailUrl ? (
          <img
            src={resolveApiLink(post.thumbnailUrl)}
            alt=""
            className="h-full w-full object-cover"
            loading="lazy"
          />
        ) : (
          <Fallback className="h-5 w-5 text-slate-400 dark:text-slate-500" aria-hidden="true" />
        )}
      </div>
      <span className="absolute -right-1 -bottom-1">
        <PlatformMark
          platform={post.platform}
          size="h-5 w-5 rounded-md ring-2 ring-white dark:ring-slate-900 [&_svg]:h-3 [&_svg]:w-3"
        />
      </span>
    </div>
  );
}
