import { AI_PROVIDER_LABELS, AI_REVIEW_LIMITS, AI_REVIEW_SOURCES } from '@socialhub/shared';
import { useMutation } from '@tanstack/react-query';
import { Download, MessageSquareQuote } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Callout } from '../../components/ui/Callout.jsx';
import { FormError, Input, Select, Textarea } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { composerActions } from '../composer/model/composerState.js';
import { mediaItemFromAsset } from '../composer/model/serialize.js';
import { getComposerCapabilities } from '../composer/services/capabilities.js';
import { uploadToLibrary } from '../media/api.js';
import { quoteCardBlob, quoteCardFile } from './quoteCard.js';

const SOURCE_LABELS = {
  GOOGLE: 'Google',
  FACEBOOK: 'Facebook',
  WHATSAPP: 'WhatsApp',
  OTHER: 'Somewhere else',
};

/**
 * "Review to post": the AI turns a happy customer's review into a thank-you post, and a square
 * quote picture with their words is drawn in the browser. Everything is shown and editable;
 * it goes into the post only with "Use in my post", after the person confirms that the
 * customer agreed to be shared.
 */
export function ReviewPostDialog({ workspaceId, provider, state, dispatch, pageName, onClose }) {
  const { workspace } = useWorkspace();
  const kit = workspace.brandKit ?? {};
  const colors = (kit.colors ?? []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  const [review, setReview] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [source, setSource] = useState('GOOGLE');
  const [caption, setCaption] = useState('');
  const [quote, setQuote] = useState('');
  const [consent, setConsent] = useState(false);
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState({ key: '', url: null });
  const name = AI_PROVIDER_LABELS[provider.provider];
  const canUpload = getComposerCapabilities().mediaUpload;
  const write = useMutation({
    mutationFn: (body) => api.post(`/workspaces/${workspaceId}/ai/assist/review-post`, body),
    onSuccess: (answer) => {
      setCaption(answer.caption);
      setQuote(answer.quote);
    },
  });
  const answer = write.data;
  const shownName = reviewer.trim();
  const sourceName = AI_REVIEW_SOURCES[source] || null;
  const previewKey = `${quote}|${shownName}|${sourceName}`;
  const shown = quote && preview.key === previewKey ? preview.url : null;

  // The quote picture, drawn again a moment after the quote or name changes.
  useEffect(() => {
    if (!quote.trim()) return undefined;
    let url = null;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const blob = await quoteCardBlob({
          quote: quote.trim(),
          reviewer: shownName,
          source: sourceName,
          colors,
          kit,
        });
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPreview({ key: previewKey, url });
      } catch {
        // No preview; the post can still be used without the picture.
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
    // `colors` and `kit` come from the workspace and only change with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  const ask = () =>
    write.mutate({
      review: review.trim(),
      reviewer: shownName,
      source,
      ...(pageName ? { pageName } : {}),
    });

  const use = async () => {
    setAdding(true);
    const before = { caption: state.caption, hashtags: state.hashtags ?? [] };
    dispatch(composerActions.setCaption(caption.trim()));
    const added = (answer?.hashtags ?? []).filter((t) => !before.hashtags.includes(t));
    if (added.length) dispatch(composerActions.addHashtags(added));
    let pictureAdded = false;
    if (canUpload && quote.trim()) {
      try {
        const file = await quoteCardFile({
          quote: quote.trim(),
          reviewer: shownName,
          source: sourceName,
          colors,
          kit,
        });
        const asset = await uploadToLibrary(workspaceId, file);
        dispatch(composerActions.addMedia([mediaItemFromAsset(asset, asset.id)]));
        pictureAdded = true;
      } catch (err) {
        toast.error('The quote picture was not added', { description: err?.message });
      }
    }
    setAdding(false);
    toast.success(pictureAdded ? 'The post and the quote picture are in' : 'The post is in', {
      action: {
        label: 'Undo text',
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
      onClose={adding ? undefined : onClose}
      dismissible={!adding}
      size="lg"
      title="Review to post"
      description={`Paste a happy customer's review. ${name} writes a thank-you post, and a quote picture is made with their words.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={adding}>
            Close
          </Button>
          {answer ? (
            <Button disabled={!consent || !caption.trim()} loading={adding} onClick={use}>
              Use in my post
            </Button>
          ) : (
            <Button loading={write.isPending} disabled={review.trim().length < 10} onClick={ask}>
              <MessageSquareQuote className="h-4 w-4" aria-hidden="true" />
              Write the post
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <Textarea
          label="The review"
          rows={4}
          maxLength={AI_REVIEW_LIMITS.TEXT_MAX}
          placeholder="Paste the customer's words here"
          value={review}
          disabled={write.isPending}
          onChange={(e) => setReview(e.target.value)}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Show the customer as"
            placeholder="For example: Priya S."
            maxLength={AI_REVIEW_LIMITS.NAME_MAX}
            value={reviewer}
            disabled={write.isPending}
            onChange={(e) => setReviewer(e.target.value)}
            hint="A first name and initial is enough. Leave empty to keep them anonymous."
          />
          <Select
            label="Where was the review?"
            value={source}
            disabled={write.isPending}
            onChange={(e) => setSource(e.target.value)}
          >
            {Object.keys(AI_REVIEW_SOURCES).map((key) => (
              <option key={key} value={key}>
                {SOURCE_LABELS[key]}
              </option>
            ))}
          </Select>
        </div>
        <p className="text-xs text-muted">
          Sent to {name}: the review, the name as you want it shown, where it was posted, the Page
          name and your brand kit. The picture is made on this device.
        </p>
        {write.error && <FormError message={write.error.message} />}
        {answer && (
          <section aria-label="The post" className="space-y-3">
            {answer.simulated && (
              <Callout tone="violet" size="sm">
                Simulated answer: no AI provider was contacted.
              </Callout>
            )}
            <Textarea
              label="Post text (you can edit it)"
              rows={5}
              dir="auto"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
            />
            <Input
              label="Words on the picture"
              maxLength={AI_REVIEW_LIMITS.QUOTE_MAX}
              value={quote}
              onChange={(e) => setQuote(e.target.value)}
              hint="Keep the customer's own words."
            />
            {shown && (
              <div className="flex flex-col items-center gap-2 rounded-xl bg-slate-50 p-3 dark:bg-white/[0.03]">
                <img
                  src={shown}
                  alt={`Quote picture: ${quote}`}
                  className="max-h-72 rounded-lg object-contain"
                />
                <a
                  href={shown}
                  download="customer-review.jpg"
                  className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Download the picture
                </a>
              </div>
            )}
            <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>
                The customer is happy for us to share their review
                {shownName ? ' and name' : ''}.
              </span>
            </label>
          </section>
        )}
      </div>
    </Modal>
  );
}
