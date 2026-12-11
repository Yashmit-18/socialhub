import { SOCIAL_PLATFORMS } from '@socialhub/shared';
import { ChevronDown, CircleCheck, CircleDot, CircleX, Gauge } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { Card, CardBody, CardHeader } from '../../../../components/ui/Card.jsx';
import { cn } from '../../../../lib/utils.js';
import { SCORE_STATUS, scorePost } from '../../model/postScore.js';

const STATUS_STYLES = {
  [SCORE_STATUS.FIX]: {
    icon: CircleX,
    label: 'Fix',
    tint: 'text-rose-600 dark:text-rose-400',
    row: 'bg-rose-50/80 dark:bg-rose-500/[0.08]',
    hover: 'hover:bg-rose-100/70 dark:hover:bg-rose-500/[0.14]',
  },
  [SCORE_STATUS.OK]: {
    icon: CircleDot,
    label: 'Could be better',
    tint: 'text-amber-600 dark:text-amber-400',
    row: 'bg-amber-50/80 dark:bg-amber-500/[0.08]',
    hover: 'hover:bg-amber-100/70 dark:hover:bg-amber-500/[0.14]',
  },
};

/** The colour of the score: green when great, brand blue when good, amber, then red. */
function toneOf(score) {
  if (score >= 80) return { bar: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-300' };
  if (score >= 60) return { bar: 'bg-brand-600', text: 'text-brand-700 dark:text-brand-300' };
  if (score >= 40) return { bar: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-300' };
  return { bar: 'bg-rose-500', text: 'text-rose-700 dark:text-rose-300' };
}

/** The platform whose text is scored: Facebook, unless only Instagram is chosen. */
function scoredPlatform(platforms) {
  return platforms.length > 0 && !platforms.includes(SOCIAL_PLATFORMS.FACEBOOK_PAGE)
    ? SOCIAL_PLATFORMS.INSTAGRAM_ACCOUNT
    : SOCIAL_PLATFORMS.FACEBOOK_PAGE;
}

function CheckRow({ check, onSelect }) {
  const style = STATUS_STYLES[check.status];
  const Icon = style.icon;
  const content = (
    <>
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', style.tint)} aria-hidden="true" />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-slate-900 dark:text-white">
          <span className="sr-only">{style.label}: </span>
          {check.title}
        </span>
        <span className="block text-xs text-slate-600 dark:text-slate-300">{check.tip}</span>
      </span>
    </>
  );
  const rowClass = cn('flex w-full items-start gap-2.5 rounded-xl px-3 py-2 text-left', style.row);
  return (
    <li>
      {onSelect && check.field ? (
        <button
          type="button"
          onClick={() => onSelect(check.field)}
          className={cn(rowClass, style.hover, 'transition')}
        >
          {content}
        </button>
      ) : (
        <div className={rowClass}>{content}</div>
      )}
    </li>
  );
}

/**
 * "Post score": the post checked against common advice for Facebook Page posts, out of 100,
 * with one short tip for each thing that could be better. Free and instant: worked out in the
 * browser, nothing is sent anywhere. `onSelect(field)` (optional) goes to the field a tip is
 * about. `renderFix({ result, caption, platform, customized })` (optional) adds a way to fix
 * the text, such as "Fix with AI", under the tips.
 */
export function PostScoreCard({
  state,
  platforms = [],
  brandKit = null,
  onSelect,
  renderFix,
  className,
}) {
  const passedId = useId();
  const [showPassed, setShowPassed] = useState(false);
  const platform = scoredPlatform(platforms);
  const caption = state.platformCaptions?.[platform] ?? state.caption;
  const result = useMemo(
    () =>
      scorePost({
        caption,
        hashtags: state.hashtags,
        media: state.media,
        platforms,
        brandKit,
        keywords: state.keywords,
      }),
    [caption, state.hashtags, state.media, state.keywords, platforms, brandKit],
  );

  const toImprove = result.checks
    .filter((c) => c.status !== SCORE_STATUS.GOOD)
    .sort((a, b) =>
      a.status === b.status ? b.weight - a.weight : a.status === SCORE_STATUS.FIX ? -1 : 1,
    );
  const passed = result.checks.filter((c) => c.status === SCORE_STATUS.GOOD);
  const tone = result.score === null ? null : toneOf(result.score);

  return (
    <Card className={className}>
      <CardHeader
        icon={Gauge}
        title="Post score"
        description="Checked against common Facebook advice. A guide, not a promise of reach."
      />
      <CardBody className="space-y-4">
        {result.score === null ? (
          <p className="text-sm text-muted">
            Start writing to see your score out of 100, with tips.
          </p>
        ) : (
          <>
            <div className="flex items-center gap-4">
              <p className={cn('text-4xl font-semibold tabular-nums', tone.text)}>
                {result.score}
                <span className="text-base font-normal text-muted">/100</span>
              </p>
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className={cn('text-sm font-semibold', tone.text)}>{result.label}</p>
                <div
                  role="meter"
                  aria-label="Post score"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={result.score}
                  aria-valuetext={`${result.score} out of 100, ${result.label}`}
                  className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-white/10"
                >
                  <div
                    className={cn('h-full rounded-full transition-[width]', tone.bar)}
                    style={{ width: `${result.score}%` }}
                  />
                </div>
              </div>
            </div>

            {toImprove.length > 0 ? (
              <ul className="space-y-1.5" aria-label="Ways to improve">
                {toImprove.map((check) => (
                  <CheckRow key={check.id} check={check} onSelect={onSelect} />
                ))}
              </ul>
            ) : (
              <p className="flex items-center gap-2 rounded-xl bg-emerald-50/80 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-500/[0.08] dark:text-emerald-300">
                <CircleCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                Every check passed.
              </p>
            )}

            {renderFix?.({
              result,
              caption,
              platform,
              customized: state.platformCaptions?.[platform] != null,
            })}

            {passed.length > 0 && toImprove.length > 0 && (
              <div>
                <button
                  type="button"
                  aria-expanded={showPassed}
                  aria-controls={passedId}
                  onClick={() => setShowPassed((open) => !open)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-600 transition hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
                >
                  {passed.length} {passed.length === 1 ? 'check' : 'checks'} passed
                  <ChevronDown
                    className={cn('h-3.5 w-3.5 transition-transform', showPassed && 'rotate-180')}
                    aria-hidden="true"
                  />
                </button>
                {showPassed && (
                  <ul id={passedId} className="mt-1 space-y-1">
                    {passed.map((check) => (
                      <li
                        key={check.id}
                        className="flex items-center gap-2 px-2 text-xs text-slate-600 dark:text-slate-300"
                      >
                        <CircleCheck
                          className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                        {check.title}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {platforms.length > 1 && (
              <p className="text-xs text-muted">Scored for the Facebook text.</p>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
