import { AI_PROVIDER_LABELS, BRAND_KIT_LIMITS, PERMISSIONS } from '@socialhub/shared';
import { useMutation } from '@tanstack/react-query';
import { Copy, Plus, Search, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { FormError, Input, Textarea } from '../../components/ui/Field.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';

/** Shortest post worth learning from (the server leaves shorter ones out). */
const LEARN_MIN_CHARS = 20;

/** What "Learn from these posts" may fill in, in the order it is shown. */
const SUGGESTED_FIELDS = [
  ['description', 'About your business'],
  ['voice', 'Tone of voice'],
  ['avoid', 'Words or topics to avoid'],
  ['keywords', 'Search keywords'],
  ['location', 'Where you are'],
  ['hashtags', 'Hashtags on every post'],
];

/**
 * "Copy a style you like": up to five example posts (the business's own best posts, or posts of
 * a Page it admires). Every AI-written post copies their length, line breaks, emojis and tone,
 * never their words. "Learn from these posts" asks the workspace's AI writer to fill in the
 * rest of the brand kit from them, for the person to check and save.
 */
export function CopyStyleCard({ kit, set, editable }) {
  const { workspace, can } = useWorkspace();
  const posts = kit.examplePosts.length > 0 ? kit.examplePosts : [''];
  const [suggestion, setSuggestion] = useState(null);
  const learn = useMutation({
    mutationFn: (body) => api.post(`/workspaces/${workspace.id}/ai/assist/brand-style`, body),
    onSuccess: (answer) => setSuggestion(answer),
  });
  const usable = posts.map((post) => post.trim()).filter((post) => post.length >= LEARN_MIN_CHARS);

  const change = (index, value) =>
    set({ examplePosts: posts.map((post, i) => (i === index ? value : post)) });
  const remove = (index) => set({ examplePosts: posts.filter((_, i) => i !== index) });

  function applySuggestion() {
    const filled = {};
    for (const [field] of SUGGESTED_FIELDS) {
      if (suggestion.suggestion[field]) filled[field] = suggestion.suggestion[field];
    }
    set(filled);
    setSuggestion(null);
    toast.success('Brand kit filled in', {
      description: 'Check the boxes below, then press Save brand kit.',
    });
  }

  return (
    <Card>
      <CardHeader
        icon={Copy}
        title="Copy a style you like"
        description="Paste up to 5 posts whose style you like: your own best posts, or posts of a Page you admire. Every AI-written post then copies their length, line breaks, emojis and tone, never their words."
      />
      <CardBody className="space-y-4">
        {posts.map((post, index) => (
          <div key={index} className="relative">
            <Textarea
              label={`Example post ${index + 1}`}
              rows={5}
              maxLength={BRAND_KIT_LIMITS.EXAMPLE_POST_MAX}
              disabled={!editable}
              placeholder={
                index === 0
                  ? 'Paste the whole text of a post, with its emojis and line breaks'
                  : 'Paste another post'
              }
              value={post}
              onChange={(e) => change(index, e.target.value)}
            />
            {editable && (post || posts.length > 1) && (
              <button
                type="button"
                aria-label={`Remove example post ${index + 1}`}
                onClick={() => remove(index)}
                className="absolute top-0 right-0 rounded p-0.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
        {editable && (
          <div className="flex flex-wrap items-center gap-2">
            {posts.length < BRAND_KIT_LIMITS.EXAMPLE_POSTS_MAX && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => set({ examplePosts: [...posts, ''] })}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add another post
              </Button>
            )}
            {can(PERMISSIONS.AI_USE) && (
              <Button
                size="sm"
                loading={learn.isPending}
                disabled={usable.length === 0}
                onClick={() => {
                  setSuggestion(null);
                  learn.mutate({ posts: usable });
                }}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Learn from these posts
              </Button>
            )}
          </div>
        )}
        <FormError message={learn.error?.message} />
        {suggestion && (
          <div
            role="region"
            aria-label="Suggested brand kit"
            className="space-y-3 rounded-xl border border-brand-200 bg-brand-50/60 p-4 dark:border-brand-500/30 dark:bg-brand-500/10"
          >
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              Suggested from your posts
              <span className="ml-1 font-normal text-muted">
                by {AI_PROVIDER_LABELS[suggestion.provider] ?? 'your AI service'}
                {suggestion.simulated ? ' (practice answer)' : ''}
              </span>
            </p>
            <dl className="space-y-2 text-sm">
              {SUGGESTED_FIELDS.filter(([field]) => suggestion.suggestion[field]).map(
                ([field, label]) => (
                  <div key={field}>
                    <dt className="text-xs font-medium text-muted">{label}</dt>
                    <dd className="text-slate-800 dark:text-slate-100">
                      {suggestion.suggestion[field]}
                    </dd>
                  </div>
                ),
              )}
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={applySuggestion}>
                Use these
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSuggestion(null)}>
                Dismiss
              </Button>
              <span className="text-xs text-muted">
                Replaces the text in these boxes. Nothing is saved until you press Save brand kit.
              </span>
            </div>
          </div>
        )}
        <p className="text-xs text-muted">
          Saved with your brand kit and sent with AI writing requests to the AI service your
          workspace uses, only when someone presses an AI button. Paste only posts you may use as an
          example; AI posts copy the style, never the sentences.
        </p>
      </CardBody>
    </Card>
  );
}

/**
 * "Be found in search": the words people search for, the place, and hashtags added to every
 * AI-written post. AI posts work a keyword and the place into their first lines, where Facebook
 * and search engines look first.
 */
export function SearchCard({ kit, set, editable }) {
  return (
    <Card>
      <CardHeader
        icon={Search}
        title="Be found in search"
        description="AI posts work one or two of these into their first lines, where Facebook and Google look first, and always add your hashtags."
      />
      <CardBody className="space-y-4">
        <Input
          label="Search keywords"
          maxLength={BRAND_KIT_LIMITS.KEYWORDS_MAX}
          disabled={!editable}
          placeholder="For example: restaurant in Kota, family dinner Kota, best pizza Talwandi"
          hint="What people type to find a business like yours. Separate them with commas."
          value={kit.keywords}
          onChange={(e) => set({ keywords: e.target.value })}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Where you are"
            maxLength={BRAND_KIT_LIMITS.LOCATION_MAX}
            disabled={!editable}
            placeholder="For example: Talwandi, Kota, Rajasthan"
            value={kit.location}
            onChange={(e) => set({ location: e.target.value })}
          />
          <Input
            label="Hashtags on every post"
            maxLength={BRAND_KIT_LIMITS.HASHTAGS_MAX}
            disabled={!editable}
            placeholder="#YourBrand #Kota"
            hint={`Up to ${BRAND_KIT_LIMITS.HASHTAGS_COUNT}, separated by spaces. One word each.`}
            value={kit.hashtags}
            onChange={(e) => set({ hashtags: e.target.value })}
          />
        </div>
      </CardBody>
    </Card>
  );
}
