import { audiencePlaceCount } from '@socialhub/shared';
import { Clapperboard } from 'lucide-react';
import { composerActions } from '../../model/composerState.js';
import { canBeReel, videoReelIssues } from '../../model/reel.js';

/**
 * "Post as a Reel on Facebook": offered when a Facebook Page is chosen and the post is videos
 * only. Problems with the chosen videos are shown right here, as well as in the checks list.
 */
export function ReelChoice({ state, dispatch, accounts }) {
  if (!canBeReel(state, accounts)) return null;
  const checked = state.facebookReel === true;
  const several = state.media.length > 1;
  const problems = checked
    ? state.media.flatMap((item) =>
        videoReelIssues(item).map((message) =>
          several ? `${item.fileName}: ${message}` : message,
        ),
      )
    : [];
  const audienceSet = audiencePlaceCount(state.audience) > 0;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-white/10 dark:bg-white/[0.03]">
      <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-brand-600"
          checked={checked}
          onChange={(e) => dispatch(composerActions.setFacebookReel(e.target.checked))}
        />
        <span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 dark:text-white">
            <Clapperboard className="h-4 w-4 text-brand-500" aria-hidden="true" />
            Post as a Reel on Facebook
          </span>
          <span className="mt-0.5 block text-xs text-muted">
            Reels play full screen in Facebook&apos;s Reels feed. The video must be tall (9:16) and
            3 to 90 seconds long.
            {several ? ' Each video becomes a Reel of its own.' : ''} Instagram is not changed: it
            already posts a single video as a reel.
          </span>
        </span>
      </label>
      {problems.length > 0 && (
        <ul
          role="alert"
          className="mt-2 space-y-1 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:bg-rose-500/10 dark:text-rose-200"
        >
          {problems.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
      {checked && audienceSet && (
        <p className="mt-2 text-xs text-muted">
          The audience location is not used for the Reel: Facebook does not take one for Reels.
        </p>
      )}
    </div>
  );
}
