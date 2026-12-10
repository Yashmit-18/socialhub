/**
 * Social illustrations for the landing page: a sync history line, a group-sharing board and a
 * feed phone. Sample data only (landingSamples.js), hidden from assistive technology on every
 * root, and honest about the product: only a Facebook Page post is ever "Published", Instagram
 * stays a preview, and group sharing is done by people, by hand.
 */
import { Check, Copy, Megaphone, MousePointer2, RefreshCw } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { DrawnCheck, Initials, Pill, PostCard, SampleNote } from './LandingKit.jsx';
import { FEED_POSTS, GROUP_TASKS, SYNC_RUNS } from './landingSamples.js';
import { useInView } from './useMotion.js';

/* ------------------------------------------------------------------ */
/* Features: sync history                                              */
/* ------------------------------------------------------------------ */

const SYNC_STEP = 330;

/**
 * A login's sync history: the line fills, five recorded attempts pop in (the third met a
 * temporary Meta failure and the next one went through), and the latest gets a drawn check.
 * No names, numbers or dates.
 */
export function SyncHistory() {
  const [ref, inView] = useInView({ threshold: 0.6 });
  const last = SYNC_RUNS.length - 1;
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="mt-5 rounded-xl border border-(--lp-border) bg-(--lp-surface) p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium text-(--lp-text)">Sync history</p>
        <RefreshCw className="h-3 w-3 text-(--lp-faint)" />
      </div>
      <div className="relative mt-3 h-5">
        <span className="absolute inset-x-2.5 top-[9px] h-0.5 rounded-full bg-(--lp-border-strong)" />
        {inView && (
          <span
            className="lp-progress absolute inset-x-2.5 top-[9px] h-0.5 rounded-full bg-(--lp-accent)"
            style={{ animationDuration: `${SYNC_STEP * last}ms`, animationDelay: '150ms' }}
          />
        )}
        <div className="relative flex h-full items-center justify-between">
          {SYNC_RUNS.map((run, i) => (
            // A fixed slot per attempt, so nothing moves when the dots appear.
            <span key={i} className="flex h-5 w-5 items-center justify-center">
              {inView && (
                <span
                  className={cn(
                    'lp-pop flex h-5 w-5 items-center justify-center rounded-full',
                    run === 'ok' ? 'bg-emerald-400 text-[#052e1c]' : 'bg-amber-400 text-[#451a03]',
                  )}
                  style={{ animationDelay: `${150 + i * SYNC_STEP}ms` }}
                >
                  {i === last ? (
                    <DrawnCheck delay={350 + i * SYNC_STEP} className="h-3 w-3" />
                  ) : run === 'ok' ? (
                    <Check className="h-2.5 w-2.5" strokeWidth={3.5} />
                  ) : (
                    <RefreshCw className="h-2.5 w-2.5" strokeWidth={3} />
                  )}
                </span>
              )}
            </span>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-(--lp-muted)">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          Synced
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-amber-400" />
          Meta temporarily unavailable
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Roadmap: group sharing                                              */
/* ------------------------------------------------------------------ */

/** When the pointer presses "Mark as shared" on a row, counted from the board's start. */
const PRESS_AT = (i) => 1500 + i * 1100;

/** Two states in one grid cell, so the cell keeps its size when the second fades in. */
function Swap({ at, before, after, className }) {
  return (
    <span className={cn('grid justify-items-end', className)} style={{ '--at': `${at}ms` }}>
      <span className="lp-swap-out [grid-area:1/1]">{before}</span>
      <span className="lp-swap-in [grid-area:1/1]">{after}</span>
    </span>
  );
}

function TaskButtons({ at }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-flex items-center gap-1 rounded-full bg-(--lp-card-solid) px-2.5 py-1 text-[10px] font-medium text-(--lp-text) ring-1 ring-(--lp-border-strong)">
        <Copy className="h-3 w-3" /> Copy text
      </span>
      <span className="relative inline-flex">
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full bg-[#2263d7] px-2.5 py-1 text-[10px] font-medium text-white',
            at && 'lp-share-press',
          )}
          style={at ? { animationDelay: `${at - 80}ms` } : undefined}
        >
          <Check className="h-3 w-3" strokeWidth={3} /> Mark as shared
        </span>
        {at && (
          <MousePointer2
            className="lp-share-pointer absolute top-3 right-3 h-4 w-4 fill-white text-slate-900"
            style={{ animationDelay: `${at - 600}ms` }}
          />
        )}
      </span>
    </span>
  );
}

function TaskRow({ task: { group, initials, tint, by }, index }) {
  const at = by ? PRESS_AT(index) : null;
  const toShare = <Pill tone="blue">To share</Pill>;
  return (
    <li
      className="lp-tick flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-(--lp-border) bg-(--lp-card-solid) px-3 py-2.5"
      style={{ '--i': index }}
    >
      <Initials text={initials} className={cn('h-8 w-8 rounded-lg', tint)} />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-[12px] font-semibold text-(--lp-text)">{group}</p>
        <p className="truncate text-[10px] text-(--lp-muted)">Post as Bloom Bakery</p>
      </div>
      {by ? <Swap at={at} before={toShare} after={<Pill tone="mint">Shared</Pill>} /> : toShare}
      {by ? (
        <Swap
          at={at}
          className="ml-auto"
          before={<TaskButtons at={at} />}
          after={
            <span className="inline-flex items-center gap-1.5 py-0.5 text-[11px] text-(--lp-muted)">
              <Initials text={by.initials} className={cn('h-5 w-5 text-[8px]', by.tint)} />
              Shared by {by.name}
            </span>
          }
        />
      ) : (
        <span className="ml-auto">
          <TaskButtons />
        </span>
      )}
    </li>
  );
}

/**
 * Group sharing as it really works: a published Page post becomes one task per group, and
 * teammates post it by hand and mark it as shared. Plays once when the board comes into view.
 */
export function GroupShareBoard() {
  const [ref, inView] = useInView({ threshold: 0.45 });
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={cn(
        'lp-card grid gap-6 p-5 sm:p-6 md:grid-cols-[12rem_minmax(0,1fr)] md:gap-8 lg:grid-cols-[13rem_minmax(0,1fr)]',
        inView && 'is-on',
      )}
    >
      <PostCard
        kind="facebook"
        name="Bloom Bakery"
        sub="Facebook Page"
        photo="buns"
        status={['mint', 'Published']}
        lines
        className="hidden w-full self-start shadow-(--lp-card-shadow) md:block"
      />
      <div className="min-w-0">
        <div className="flex items-start gap-3">
          <span className="lp-icon-tile h-9 w-9 rounded-lg">
            <Megaphone className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-(--lp-text)">Group sharing</p>
            <p className="mt-0.5 text-xs text-(--lp-muted)">
              One task per group. Each is posted by hand on Facebook.
            </p>
          </div>
        </div>
        <ul className="mt-4 space-y-2">
          {GROUP_TASKS.map((task, i) => (
            <TaskRow key={task.group} task={task} index={i} />
          ))}
        </ul>
        <SampleNote className="mt-3 text-right" />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Closing card: feed phone                                            */
/* ------------------------------------------------------------------ */

/**
 * A phone rising from the bottom edge of the closing card, its feed of sample previews
 * drifting upward. The caller sizes it; the phone fills the height it is given.
 */
export function FeedPhone({ className }) {
  return (
    <div aria-hidden="true" className={cn('flex flex-col items-center', className)}>
      <SampleNote className="mb-3">Sample posts</SampleNote>
      <div className="lp-phone flex w-60 min-h-0 flex-1 flex-col">
        <div className="flex justify-center pt-2 pb-1">
          <span className="h-1.5 w-14 rounded-full bg-(--lp-border-strong)" />
        </div>
        <div className="flex items-center justify-between gap-2 px-3.5 py-2">
          <span className="text-[11px] font-semibold text-(--lp-text)">Preview</span>
          <Pill tone="slate">Not published</Pill>
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <div className="lp-feed">
            {[0, 1].map((copy) => (
              <div key={copy} className="space-y-3 px-3 pb-3">
                {FEED_POSTS.map((post) => (
                  <PostCard key={post.name} {...post} lines className="shadow-none" />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
