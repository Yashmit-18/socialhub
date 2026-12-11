import {
  addWhatsappLine,
  hasWhatsappLink,
  PERMISSIONS,
  removeWhatsappLines,
  SOCIAL_PLATFORMS,
  WHATSAPP_DEFAULT_LABEL,
  WHATSAPP_LIMITS,
  WHATSAPP_NUMBER_ERROR,
  whatsappLine,
  whatsappLink,
} from '@socialhub/shared';
import { Check, ExternalLink, MessageCircle, X } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Input, Textarea } from '../../components/ui/Field.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { cn } from '../../lib/utils.js';
import { composerActions } from '../composer/model/composerState.js';
import { changedCaptions, startingWhatsapp, whatsappOf } from './whatsapp.js';

const INSTAGRAM_NOTE =
  'On Instagram the link shows as text: links in captions cannot be tapped there.';

/**
 * "Add WhatsApp link" under the caption: one click adds the workspace's saved line (such as
 * "Message us on WhatsApp: https://wa.me/…?text=…") to the end of the post, so people who see
 * it can open a chat with the message already typed. The line is plain caption text: the person
 * sees exactly what is posted and can change it. With an Undo, and a Remove once it is there.
 */
export function WhatsAppButton({ state, dispatch, platforms = [], className }) {
  const { workspace, can } = useWorkspace();
  const saved = whatsappOf(workspace);
  const savedLine = whatsappLine(saved);
  const [form, setForm] = useState(null);
  const id = useId();
  const instagram = platforms.includes(SOCIAL_PLATFORMS.INSTAGRAM_ACCOUNT);

  const captions = [
    state.caption ?? '',
    ...Object.values(state.platformCaptions ?? {}).filter((c) => c !== null && c !== undefined),
  ];
  const inPost = captions.every((text) => hasWhatsappLink(text));

  const apply = (change, done) => {
    const before = { caption: state.caption, platformCaptions: { ...state.platformCaptions } };
    const changed = changedCaptions(state, change);
    if (changed.caption !== undefined) dispatch(composerActions.setCaption(changed.caption));
    for (const [platform, text] of Object.entries(changed.platformCaptions)) {
      dispatch(composerActions.setPlatformCaption(platform, text));
    }
    const undo = () => {
      if (changed.caption !== undefined) dispatch(composerActions.setCaption(before.caption));
      for (const platform of Object.keys(changed.platformCaptions)) {
        dispatch(composerActions.setPlatformCaption(platform, before.platformCaptions[platform]));
      }
    };
    toast.success(done.title, {
      description: done.description,
      action: { label: 'Undo', onClick: undo },
    });
  };

  const add = (line) => {
    apply((text) => addWhatsappLine(text, line), {
      title: 'WhatsApp link added to your post',
      description: instagram
        ? INSTAGRAM_NOTE
        : 'People who tap it can message you, with your message already typed.',
    });
    setForm(null);
  };
  const remove = () =>
    apply(removeWhatsappLines, { title: 'WhatsApp link removed from your post' });

  if (inPost) {
    return (
      <div className={cn('flex flex-wrap items-center gap-2', className)}>
        <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          Your post has a WhatsApp link
        </span>
        <Button variant="ghost" size="sm" onClick={remove}>
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          Remove it
        </Button>
      </div>
    );
  }

  if (!form) {
    return (
      <div className={cn('flex flex-wrap items-center gap-1', className)}>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => (savedLine ? add(savedLine) : setForm(startingWhatsapp(workspace)))}
          title={savedLine || undefined}
        >
          <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
          Add WhatsApp link
        </Button>
        {savedLine && (
          <Button variant="ghost" size="sm" onClick={() => setForm(startingWhatsapp(workspace))}>
            Change the message first
          </Button>
        )}
      </div>
    );
  }

  const line = whatsappLine(form);
  const link = whatsappLink(form);
  const numberError = form.number.trim() && !line ? WHATSAPP_NUMBER_ERROR : null;
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));

  return (
    <form
      aria-labelledby={`${id}-title`}
      className={cn(
        'space-y-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-white/10 dark:bg-white/[0.03]',
        className,
      )}
      onSubmit={(e) => {
        e.preventDefault();
        if (line) add(line);
      }}
    >
      <p id={`${id}-title`} className="text-sm font-medium text-slate-800 dark:text-slate-100">
        WhatsApp link for this post
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="WhatsApp number"
          hint="With the country code."
          inputMode="tel"
          autoComplete="off"
          maxLength={WHATSAPP_LIMITS.NUMBER_MAX}
          placeholder="+91 98290 12345"
          value={form.number}
          error={numberError}
          onChange={(e) => set({ number: e.target.value })}
        />
        <Input
          label="Words before the link"
          maxLength={WHATSAPP_LIMITS.LABEL_MAX}
          placeholder={WHATSAPP_DEFAULT_LABEL}
          value={form.label}
          onChange={(e) => set({ label: e.target.value })}
        />
      </div>
      <Textarea
        label="Message already typed for them"
        hint="They can change it before sending. Keep it short: every word makes the link longer."
        rows={2}
        maxLength={WHATSAPP_LIMITS.MESSAGE_MAX}
        value={form.message}
        onChange={(e) => set({ message: e.target.value })}
      />
      {line && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
            Added at the end of your post
          </p>
          <p
            data-testid="whatsapp-line"
            className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs break-all text-slate-700 dark:bg-white/[0.05] dark:text-slate-200"
          >
            {line}
          </p>
        </div>
      )}
      {instagram && <p className="text-xs text-muted">{INSTAGRAM_NOTE}</p>}
      {!saved.number && (
        <p className="text-xs text-muted">
          {can(PERMISSIONS.WORKSPACE_UPDATE)
            ? 'To have it ready with one click every time, save it in Brand kit.'
            : 'An owner or admin can save it in Brand kit, so it is ready with one click.'}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={!line}>
          Add to post
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setForm(null)}>
          Cancel
        </Button>
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
          >
            Try the link
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            <span className="sr-only">(opens WhatsApp in a new tab)</span>
          </a>
        )}
      </div>
    </form>
  );
}
