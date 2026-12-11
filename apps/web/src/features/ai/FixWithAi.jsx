import { AI_CAPTION_FIXES, AI_PROVIDER_LABELS, PERMISSIONS } from '@socialhub/shared';
import { useMutation } from '@tanstack/react-query';
import { ArrowRight, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { FormError } from '../../components/ui/Field.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { composerActions } from '../composer/model/composerState.js';
import { SCORE_STATUS, scorePost } from '../composer/model/postScore.js';
import { readyProvider } from './labels.js';
import { useAiStatus } from './useAi.js';

/** Hashtags a fix adds to a post that has none yet. */
const FIX_HASHTAGS_MAX = 5;

/**
 * "Fix with AI" on the post score: sends the scored caption (with the Page name and keywords,
 * as Improve with AI does) and the points to fix. The workspace's AI writer fixes only those
 * points. The person sees the fixed caption and its new score before anything changes.
 * Shown only while AI is on and the person may use it.
 */
export function FixWithAi({
  state,
  dispatch,
  result,
  caption,
  platform,
  customized = false,
  platforms = [],
  brandKit = null,
  pageName = null,
}) {
  const { workspace, can } = useWorkspace();
  const status = useAiStatus(workspace.id);
  // The caption the answer was written for: once the caption changes, the answer is old.
  const [askedFor, setAskedFor] = useState(null);
  const fix = useMutation({
    mutationFn: (body) => api.post(`/workspaces/${workspace.id}/ai/assist/caption`, body),
  });

  if (!can(PERMISSIONS.AI_USE) || !can(PERMISSIONS.CONTENT_CREATE) || !status.data?.enabled) {
    return null;
  }
  const provider = readyProvider(status.data);
  const text = String(caption ?? '').trim();
  const points = result.checks
    .filter((check) => check.status !== SCORE_STATUS.GOOD && AI_CAPTION_FIXES.includes(check.id))
    .map((check) => check.id);
  const answer = fix.data && askedFor === text ? fix.data : null;
  if (!answer && points.length === 0) return null;

  if (answer) {
    const suggestion = answer.suggestion;
    const added = state.hashtags.length === 0 ? suggestion.hashtags.slice(0, FIX_HASHTAGS_MAX) : [];
    const after = scorePost({
      caption: suggestion.caption,
      hashtags: [...state.hashtags, ...added],
      media: state.media,
      platforms,
      brandKit,
      keywords: state.keywords,
    });
    const use = () => {
      dispatch(
        customized
          ? composerActions.setPlatformCaption(platform, suggestion.caption)
          : composerActions.setCaption(suggestion.caption),
      );
      if (added.length > 0) dispatch(composerActions.addHashtags(added));
      fix.reset();
      setAskedFor(null);
      toast.success('Caption fixed', { description: `New score: ${after.score} out of 100.` });
    };
    return (
      <div
        role="region"
        aria-label="Fixed caption"
        className="space-y-3 rounded-xl border border-brand-200 bg-brand-50/60 p-3 dark:border-brand-500/30 dark:bg-brand-500/10"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
            Fixed by {AI_PROVIDER_LABELS[answer.provider] ?? 'your AI service'}
            {answer.simulated ? ' (practice answer)' : ''}
          </p>
          <p className="flex items-center gap-1 text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
            <span className="sr-only">Score </span>
            {result.score}
            <ArrowRight className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
            <span className="sr-only"> becomes </span>
            {after.score}
          </p>
        </div>
        <p className="max-h-60 overflow-y-auto rounded-lg bg-white p-3 text-sm whitespace-pre-wrap text-slate-800 shadow-sm dark:bg-white/[0.04] dark:text-slate-100">
          {suggestion.caption}
        </p>
        {added.length > 0 && (
          <p className="text-xs text-muted">Also adds {added.map((tag) => `#${tag}`).join(' ')}</p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={use}>
            Use this
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              fix.reset();
              setAskedFor(null);
            }}
          >
            Keep mine
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="tonal"
          size="sm"
          loading={fix.isPending}
          disabled={!provider || !text}
          onClick={() => {
            setAskedFor(text);
            fix.mutate({
              caption: text,
              platform,
              ...(pageName ? { pageName } : {}),
              keywords: state.keywords ?? [],
              fix: points,
            });
          }}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          Fix with AI
        </Button>
        <span className="text-xs text-muted">
          {!provider
            ? can(PERMISSIONS.AI_PROVIDERS_MANAGE)
              ? 'Add an AI key and choose a default model in Settings › AI providers to use this.'
              : 'An owner or admin can switch this on in Settings › AI providers.'
            : !text
              ? 'Write a caption first.'
              : `Fixes ${points.length === 1 ? 'this point' : `these ${points.length} points`} in your text, keeping the rest.`}
        </span>
      </div>
      <FormError message={fix.error?.message} />
    </div>
  );
}
