import { CircleDashed } from 'lucide-react';
import { composerActions, MEDIA_KINDS } from '../../model/composerState.js';
import { canBeStory, storyProblems, storyWhere } from '../../model/story.js';

/**
 * "Post as a story": offered when the post is one photo or one video and a Facebook Page or an
 * Instagram account is chosen. The whole post then goes out as a story on each of them.
 * Problems with the file are shown right here, as well as in the checks list.
 */
export function StoryChoice({ state, dispatch, accounts }) {
  if (!canBeStory(state, accounts)) return null;
  const checked = state.story === true;
  const where = storyWhere(accounts);
  const video = state.media[0]?.kind === MEDIA_KINDS.VIDEO;
  const problems = checked ? storyProblems(state, accounts) : [];
  const several = new Set(problems.map((problem) => problem.platform)).size > 1;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-white/10 dark:bg-white/[0.03]">
      <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-brand-600"
          checked={checked}
          onChange={(e) => dispatch(composerActions.setStory(e.target.checked))}
        />
        <span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 dark:text-white">
            <CircleDashed className="h-4 w-4 text-brand-500" aria-hidden="true" />
            Post as a story on {where}
          </span>
          <span className="mt-0.5 block text-xs text-muted">
            A story fills the screen and disappears after 24 hours. It shows only the{' '}
            {video ? 'video' : 'photo'}: the caption is not posted.
            {video
              ? ' The video must be 3 to 60 seconds long, and tall (9:16) for Facebook.'
              : ' A tall photo (9:16) fills the screen best.'}{' '}
            To post it normally and as a story, leave this off and choose “Also share it as a story”
            when you publish.
          </span>
        </span>
      </label>
      {problems.length > 0 && (
        <ul
          role="alert"
          className="mt-2 space-y-1 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:bg-rose-500/10 dark:text-rose-200"
        >
          {problems.map((problem) => (
            <li key={`${problem.platform}:${problem.message}`}>
              {several ? `${problem.label}: ` : ''}
              {problem.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
