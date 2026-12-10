import { AI_ASSIST_GOALS, AI_PROVIDER_LABELS, PERMISSIONS } from '@socialhub/shared';
import { useMutation } from '@tanstack/react-query';
import { Languages, Lightbulb, MessageSquareQuote, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { FormError, Select } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { cn } from '../../lib/utils.js';
import { composerActions } from '../composer/model/composerState.js';
import { readyProvider } from './labels.js';
import { PostIdeasDialog } from './PostIdeasDialog.jsx';
import { TranslateDialog } from './TranslateDialog.jsx';
import { ReviewPostDialog } from './ReviewPostDialog.jsx';
import { useAiStatus } from './useAi.js';

const GOALS = [
  { value: AI_ASSIST_GOALS.REACH, label: 'Reach more people' },
  { value: AI_ASSIST_GOALS.ENGAGEMENT, label: 'Get more comments' },
  { value: AI_ASSIST_GOALS.SALES, label: 'Get enquiries and orders' },
];

function Chips({ items, prefix = '' }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((item) => (
        <li key={item}>
          <Badge>
            {prefix}
            {item}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Improve with AI" under the caption: sends the caption (and the Page name, the chosen
 * keywords and the goal) to the workspace's AI provider when the person asks, then shows a
 * better caption, hashtags, keywords and tips. Nothing changes in the post until they pick what
 * to use. Shown only while AI is switched on for the site and the person may use it.
 */
export function AiCaptionHelper({ state, dispatch, platform, pageName, className }) {
  const { workspace, can } = useWorkspace();
  const status = useAiStatus(workspace.id);
  const [open, setOpen] = useState(false);
  const [ideasOpen, setIdeasOpen] = useState(false);
  const [translateOpen, setTranslateOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [goal, setGoal] = useState(AI_ASSIST_GOALS.REACH);
  const improve = useMutation({
    mutationFn: (body) => api.post(`/workspaces/${workspace.id}/ai/assist/caption`, body),
  });

  if (!can(PERMISSIONS.AI_USE) || !status.data?.enabled) return null;
  const provider = readyProvider(status.data);
  const caption = state.caption.trim();
  const answer = improve.data;
  const suggestion = answer?.suggestion;

  const ask = () =>
    improve.mutate({
      caption,
      goal,
      platform,
      ...(pageName ? { pageName } : {}),
      keywords: state.keywords ?? [],
    });
  const close = () => {
    setOpen(false);
    improve.reset();
  };
  const use = ({ text = false, hashtags = false, keywords = false }) => {
    if (text) dispatch(composerActions.setCaption(suggestion.caption));
    if (hashtags && suggestion.hashtags.length) {
      dispatch(composerActions.addHashtags(suggestion.hashtags));
    }
    if (keywords && suggestion.keywords.length) {
      dispatch(composerActions.addKeywords(suggestion.keywords));
    }
    toast.success(
      text && hashtags && keywords
        ? 'The AI suggestion is in your post'
        : text
          ? 'Caption replaced'
          : hashtags
            ? 'Hashtags added'
            : 'Keywords added',
    );
    if (text && hashtags && keywords) close();
  };

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <Button
        variant="tonal"
        size="sm"
        disabled={!caption || !provider}
        onClick={() => setOpen(true)}
      >
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        Improve with AI
      </Button>
      <Button variant="ghost" size="sm" disabled={!provider} onClick={() => setIdeasOpen(true)}>
        <Lightbulb className="h-3.5 w-3.5" aria-hidden="true" />
        Get post ideas
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={!caption || !provider}
        onClick={() => setTranslateOpen(true)}
      >
        <Languages className="h-3.5 w-3.5" aria-hidden="true" />
        Translate
      </Button>
      <Button variant="ghost" size="sm" disabled={!provider} onClick={() => setReviewOpen(true)}>
        <MessageSquareQuote className="h-3.5 w-3.5" aria-hidden="true" />
        Review to post
      </Button>
      {!provider ? (
        <span className="text-xs text-muted">
          {can(PERMISSIONS.AI_PROVIDERS_MANAGE)
            ? 'Add an AI key and choose a default model in Settings › AI providers to use this.'
            : 'An owner or admin can switch this on in Settings › AI providers.'}
        </span>
      ) : (
        !caption && (
          <span className="text-xs text-muted">
            Write a caption to improve it, or get ideas for a new post.
          </span>
        )
      )}

      {reviewOpen && provider && (
        <ReviewPostDialog
          workspaceId={workspace.id}
          provider={provider}
          state={state}
          dispatch={dispatch}
          pageName={pageName}
          onClose={() => setReviewOpen(false)}
        />
      )}
      {translateOpen && provider && (
        <TranslateDialog
          workspaceId={workspace.id}
          provider={provider}
          caption={caption}
          onClose={() => setTranslateOpen(false)}
          onUse={(text) => {
            const before = state.caption;
            dispatch(composerActions.setCaption(text));
            setTranslateOpen(false);
            toast.success('The translation is in your caption', {
              action: {
                label: 'Undo',
                onClick: () => dispatch(composerActions.setCaption(before)),
              },
            });
          }}
        />
      )}
      {ideasOpen && provider && (
        <PostIdeasDialog
          workspaceId={workspace.id}
          provider={provider}
          state={state}
          dispatch={dispatch}
          platform={platform}
          pageName={pageName}
          onClose={() => setIdeasOpen(false)}
        />
      )}
      {open && provider && (
        <Modal
          open
          onClose={close}
          size="lg"
          title="Improve with AI"
          description={`${AI_PROVIDER_LABELS[provider.provider]} suggests a better caption, hashtags and keywords for more reach. Nothing in your post changes until you choose what to use.`}
          footer={
            <>
              <Button variant="secondary" onClick={close}>
                Close
              </Button>
              {suggestion ? (
                <Button onClick={() => use({ text: true, hashtags: true, keywords: true })}>
                  Use all
                </Button>
              ) : (
                <Button loading={improve.isPending} onClick={ask}>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  Write a suggestion
                </Button>
              )}
            </>
          }
        >
          <div className="space-y-4">
            <Select
              label="What should this post do?"
              value={goal}
              disabled={improve.isPending}
              onChange={(e) => {
                setGoal(e.target.value);
                improve.reset();
              }}
            >
              {GOALS.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </Select>
            <p className="text-xs text-muted">
              Sent to {AI_PROVIDER_LABELS[provider.provider]}: your caption
              {pageName ? `, the Page name (${pageName})` : ''}
              {state.keywords?.length ? ' and your keywords' : ''}. Nothing else.
            </p>
            {improve.error && <FormError message={improve.error.message} />}
            {suggestion && (
              <section aria-label="AI suggestion" className="space-y-4">
                {answer.simulated && (
                  <Callout tone="violet" size="sm">
                    Simulated answer: no AI provider was contacted.
                  </Callout>
                )}
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Suggested caption
                    </h3>
                    <Button variant="secondary" size="sm" onClick={() => use({ text: true })}>
                      Use this caption
                    </Button>
                  </div>
                  <p
                    dir="auto"
                    className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm whitespace-pre-wrap text-slate-800 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-100"
                  >
                    {suggestion.caption}
                  </p>
                </div>
                {suggestion.hashtags.length > 0 && (
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Hashtags
                      </h3>
                      <Button variant="secondary" size="sm" onClick={() => use({ hashtags: true })}>
                        Add hashtags
                      </Button>
                    </div>
                    <Chips items={suggestion.hashtags} prefix="#" />
                  </div>
                )}
                {suggestion.keywords.length > 0 && (
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        SEO keywords
                      </h3>
                      <Button variant="secondary" size="sm" onClick={() => use({ keywords: true })}>
                        Add keywords
                      </Button>
                    </div>
                    <Chips items={suggestion.keywords} />
                  </div>
                )}
                {suggestion.tips.length > 0 && (
                  <div>
                    <h3 className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                      <Lightbulb className="h-4 w-4 text-amber-500" aria-hidden="true" />
                      Tips
                    </h3>
                    <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-300">
                      {suggestion.tips.map((tip) => (
                        <li key={tip}>{tip}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="text-xs text-muted">
                  Check the facts before you post: AI can make mistakes.{' '}
                  <button
                    type="button"
                    className="font-medium text-brand-700 hover:underline dark:text-brand-300"
                    onClick={ask}
                    disabled={improve.isPending}
                  >
                    Write another suggestion
                  </button>
                </p>
              </section>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
