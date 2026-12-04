import { AI_ASSIST_GOALS, AI_LIMITS, AI_PROVIDER_LABELS } from '@socialhub/shared';
import { useMutation } from '@tanstack/react-query';
import { Camera, Lightbulb } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { FormError, Select, Textarea } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { api } from '../../lib/api.js';
import { composerActions } from '../composer/model/composerState.js';

const GOALS = [
  { value: AI_ASSIST_GOALS.REACH, label: 'Reach more people' },
  { value: AI_ASSIST_GOALS.ENGAGEMENT, label: 'Get more comments' },
  { value: AI_ASSIST_GOALS.SALES, label: 'Get enquiries and orders' },
];

/**
 * "Get post ideas": the AI suggests several ready-to-edit posts for the business (a title, a
 * full caption, hashtags and the photo or video that suits it). Only the topic typed here, the
 * goal, the platform and the Page name are sent. Picking an idea puts it in the composer, with
 * an Undo; nothing is published.
 */
export function PostIdeasDialog({
  workspaceId,
  provider,
  state,
  dispatch,
  platform,
  pageName,
  onClose,
}) {
  const [topic, setTopic] = useState('');
  const [goal, setGoal] = useState(AI_ASSIST_GOALS.REACH);
  const suggest = useMutation({
    mutationFn: (body) => api.post(`/workspaces/${workspaceId}/ai/assist/ideas`, body),
  });
  const name = AI_PROVIDER_LABELS[provider.provider];
  const answer = suggest.data;

  const ask = () =>
    suggest.mutate({
      topic: topic.trim(),
      goal,
      platform,
      ...(pageName ? { pageName } : {}),
      count: 6,
    });

  const pickIdea = (idea) => {
    const before = { caption: state.caption, hashtags: state.hashtags ?? [] };
    dispatch(composerActions.setCaption(idea.caption));
    const added = idea.hashtags.filter((tag) => !before.hashtags.includes(tag));
    if (added.length) dispatch(composerActions.addHashtags(added));
    toast.success(`“${idea.title}” is in your post`, {
      description: 'Fill in anything in [square brackets] before you publish.',
      action: {
        label: 'Undo',
        onClick: () => {
          dispatch(composerActions.setCaption(before.caption));
          for (const tag of added) dispatch(composerActions.removeHashtag(tag));
        },
      },
    });
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Get post ideas"
      description={`${name} suggests ready-to-edit posts for your business. Pick one and it goes into your post; nothing is published.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button loading={suggest.isPending} onClick={ask}>
            <Lightbulb className="h-4 w-4" aria-hidden="true" />
            {answer ? 'Suggest other ideas' : 'Suggest ideas'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Textarea
          label={
            <>
              What&apos;s happening in your business?{' '}
              <span className="font-normal text-muted">(optional)</span>
            </>
          }
          rows={3}
          maxLength={AI_LIMITS.ASSIST_TOPIC_MAX}
          placeholder="For example: new winter menu, weekend opening hours, a team member's birthday"
          value={topic}
          disabled={suggest.isPending}
          onChange={(e) => setTopic(e.target.value)}
        />
        <Select
          label="What should the posts do?"
          value={goal}
          disabled={suggest.isPending}
          onChange={(e) => setGoal(e.target.value)}
        >
          {GOALS.map((g) => (
            <option key={g.value} value={g.value}>
              {g.label}
            </option>
          ))}
        </Select>
        <p className="text-xs text-muted">
          Sent to {name}: what you type above, the goal
          {pageName ? ` and the Page name (${pageName})` : ''}. Nothing else.
        </p>
        {suggest.error && <FormError message={suggest.error.message} />}
        {answer && (
          <section aria-label="Post ideas" className="space-y-3">
            {answer.simulated && (
              <Callout tone="violet" size="sm">
                Simulated answer: no AI provider was contacted.
              </Callout>
            )}
            <ul className="space-y-3">
              {answer.ideas.map((idea, index) => (
                <li
                  // Ideas have no id; their order is fixed for one answer.
                  key={index}
                  className="rounded-xl border border-slate-200 p-3.5 dark:border-white/10"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {idea.title}
                    </h3>
                    <Button
                      variant="tonal"
                      size="sm"
                      aria-label={`Use the idea “${idea.title}”`}
                      onClick={() => pickIdea(idea)}
                    >
                      Use this idea
                    </Button>
                  </div>
                  <p
                    dir="auto"
                    className="mt-1.5 text-sm whitespace-pre-wrap text-slate-700 dark:text-slate-200"
                  >
                    {idea.caption}
                  </p>
                  {idea.hashtags.length > 0 && (
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {idea.hashtags.map((tag) => (
                        <li key={tag}>
                          <Badge>#{tag}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                  {idea.media && (
                    <p className="mt-2 flex items-start gap-1.5 text-xs text-muted">
                      <Camera className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {idea.media}
                    </p>
                  )}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted">
              Check the facts before you post: AI can make mistakes.
            </p>
          </section>
        )}
      </div>
    </Modal>
  );
}
