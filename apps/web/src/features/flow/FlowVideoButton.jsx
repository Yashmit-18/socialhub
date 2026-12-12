import {
  AI_LIMITS,
  AI_PROVIDER_LABELS,
  AI_VIDEO_PROMPT_LIMITS,
  MEDIA_KINDS,
  composeVideoPrompt,
} from '@socialhub/shared';
import { useMutation } from '@tanstack/react-query';
import { Copy, ExternalLink, Film, Upload, Wand2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { buttonClass } from '../../components/ui/buttonClass.js';
import { FormError, Input, Select, Textarea } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { copyText } from '../../lib/accountOrganization.js';
import { readyProvider } from '../ai/labels.js';
import { useAiStatus } from '../ai/useAi.js';
import {
  FLOW_SHAPES,
  FLOW_SOUNDS,
  FLOW_URL,
  VIDEO_ACCEPT,
  isPostVideo,
  startingIdea,
  templateScene,
} from './flowVideo.js';

function Step({ number, title, children }) {
  return (
    <section aria-label={title} className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
        <span className="grid h-5 w-5 place-items-center rounded-full bg-brand-600 text-xs text-white">
          {number}
        </span>
        {title}
      </h3>
      {children}
    </section>
  );
}

function FlowVideoDialog({ caption, pageName, photoIds, onAdd, onClose }) {
  const { workspace } = useWorkspace();
  const status = useAiStatus(workspace.id);
  const writer = readyProvider(status.data);
  const writerName = writer ? AI_PROVIDER_LABELS[writer.provider] : null;
  const style = String(workspace.brandKit?.imageStyle ?? '').trim();

  const [idea, setIdea] = useState(() => startingIdea(caption));
  const [shape, setShape] = useState('9:16');
  const [sound, setSound] = useState('ambient');
  const [speech, setSpeech] = useState('');
  const [useBrand, setUseBrand] = useState(true);
  const [prompt, setPrompt] = useState('');
  const [replacePhotos, setReplacePhotos] = useState(true);
  const [fileError, setFileError] = useState('');
  const fileRef = useRef(null);

  const write = useMutation({
    mutationFn: (body) => api.post(`/workspaces/${workspace.id}/ai/assist/video-prompt`, body),
    onSuccess: (answer) => setPrompt(answer.prompt),
  });
  const words = speech.trim();
  const missing = !idea.trim()
    ? 'Say what the video should show.'
    : sound === 'voice' && !words
      ? 'Write what the voice says.'
      : '';
  const withStyle = Boolean(style) && useBrand;

  const withoutAi = () =>
    setPrompt(
      composeVideoPrompt({
        scene: templateScene({ idea, style: withStyle ? style : '' }),
        shape,
        sound,
        speech: words,
      }),
    );
  const makePrompt = () => {
    if (missing) return;
    if (!writer) {
      withoutAi();
      return;
    }
    write.mutate({
      idea: idea.trim(),
      shape,
      sound,
      ...(sound === 'voice' ? { speech: words } : {}),
      useBrandStyle: withStyle,
      ...(caption.trim() ? { caption: caption.trim().slice(0, AI_LIMITS.ASSIST_TEXT_MAX) } : {}),
      ...(pageName ? { pageName } : {}),
    });
  };
  // A change to the request means the prompt shown no longer matches it.
  const changed = (set) => (value) => {
    set(value);
    setPrompt('');
    write.reset();
  };

  const copy = async () => {
    if (await copyText(prompt)) toast.success('Prompt copied. Paste it into Google Flow.');
    else toast.error('Your browser did not allow copying. Select the prompt and copy it.');
  };
  const pick = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!isPostVideo(file)) {
      setFileError('Choose the MP4 video you downloaded from Google Flow.');
      return;
    }
    onAdd(file, replacePhotos ? photoIds : []);
  };
  const flowShape = FLOW_SHAPES.find((s) => s.id === shape) ?? FLOW_SHAPES[0];

  return (
    <Modal
      open
      onClose={write.isPending ? undefined : onClose}
      dismissible={!write.isPending}
      size="lg"
      title="Make a video with Google Flow"
      description="SocialHub writes the prompt. You make the video on Google Flow with your own Google account, then add it to this post."
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-6">
        <Step number={1} title="Describe the video">
          <Textarea
            label="What should the video show?"
            rows={3}
            maxLength={AI_VIDEO_PROMPT_LIMITS.IDEA_MAX}
            placeholder="Our villas at sunset, seen from a drone"
            value={idea}
            disabled={write.isPending}
            onChange={(e) => changed(setIdea)(e.target.value)}
          />
          <SegmentedControl
            label="Shape"
            model="radio"
            size="sm"
            options={FLOW_SHAPES.map((s) => [s.id, `${s.name} · ${s.hint}`])}
            value={shape}
            onChange={changed(setShape)}
          />
          <Select
            label="Sound"
            value={sound}
            disabled={write.isPending}
            onChange={(e) => changed(setSound)(e.target.value)}
          >
            {FLOW_SOUNDS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
          {sound === 'voice' && (
            <Input
              label="What the voice says"
              hint="Keep it short: about 15 words fit in an 8-second video."
              maxLength={AI_VIDEO_PROMPT_LIMITS.SPEECH_MAX}
              value={speech}
              disabled={write.isPending}
              onChange={(e) => changed(setSpeech)(e.target.value)}
            />
          )}
          {style && (
            <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={useBrand}
                disabled={write.isPending}
                onChange={(e) => changed(setUseBrand)(e.target.checked)}
              />
              <span>
                Use my brand style
                <span className="block text-xs text-muted">
                  From your Brand kit: {style.length > 90 ? `${style.slice(0, 90)}…` : style}
                </span>
              </span>
            </label>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              loading={write.isPending}
              disabled={Boolean(missing)}
              onClick={makePrompt}
            >
              <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
              {writer ? `Write the prompt with ${writerName}` : 'Make the prompt'}
            </Button>
            {write.isError && (
              <Button size="sm" variant="secondary" onClick={withoutAi}>
                Make it without AI
              </Button>
            )}
            {missing && <span className="text-xs text-muted">{missing}</span>}
          </div>
          {writer ? (
            <p className="text-xs text-muted">
              Sent to {writerName}: your idea{caption.trim() ? ', your caption (as context)' : ''}
              {pageName ? `, the Page name (${pageName})` : ''} and your Brand kit text. Nothing is
              sent to Google Flow: you paste the prompt there yourself.
            </p>
          ) : (
            <p className="text-xs text-muted">
              No AI writer is set up, so SocialHub makes the prompt from your idea. An owner or
              admin can add a Google Gemini key in Settings › AI providers for better prompts.
            </p>
          )}
          {write.error && <FormError message={write.error.message} />}
        </Step>

        {prompt && (
          <Step number={2} title="Make the video in Google Flow">
            <Textarea
              label="Prompt for Google Flow"
              hint="You can change it before you copy it."
              rows={7}
              maxLength={AI_VIDEO_PROMPT_LIMITS.PROMPT_MAX}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={copy}>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy the prompt
              </Button>
              <a
                className={buttonClass({ variant: 'secondary', size: 'sm' })}
                href={FLOW_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                Open Google Flow
              </a>
            </div>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-200">
              <li>In Flow, sign in with your Google account and start a new project.</li>
              <li>
                Choose text to video, set the shape to {flowShape.flow}, paste the prompt and press
                Generate.
              </li>
              <li>When the video is ready, download it (MP4).</li>
            </ol>
            <p className="text-xs text-muted">
              Flow is Google&apos;s own site: Google gives free accounts a number of credits each
              day and may ask you to try again at busy times. SocialHub does not open or control
              Flow for you.
            </p>
          </Step>
        )}

        {prompt && (
          <Step number={3} title="Add the video to your post">
            {photoIds.length > 0 && (
              <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-brand-600"
                  checked={replacePhotos}
                  onChange={(e) => setReplacePhotos(e.target.checked)}
                />
                <span>
                  Remove the photos from this post
                  <span className="block text-xs text-muted">
                    Facebook cannot post photos and a video together.
                  </span>
                </span>
              </label>
            )}
            <input
              ref={fileRef}
              type="file"
              accept={VIDEO_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              aria-label="The video you downloaded from Google Flow"
              onChange={pick}
            />
            <Button
              size="sm"
              variant="tonal"
              onClick={() => {
                setFileError('');
                fileRef.current?.click();
              }}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Choose the downloaded video
            </Button>
            {fileError && <FormError message={fileError} />}
          </Step>
        )}
      </div>
    </Modal>
  );
}

/**
 * "Make a video with Google Flow" in the composer's media section (shown when uploads work):
 * the AI (or, without one, the browser) writes a prompt; the person makes the video on Google
 * Flow and adds the downloaded MP4, which is uploaded like any video.
 *
 * `media` is the composer's media manager (removeMedia) and `onAddFiles` its addFiles.
 */
export function FlowVideoButton({ items, media, onAddFiles, caption = '', pageName, className }) {
  const [open, setOpen] = useState(false);
  if (!onAddFiles) return null;
  const photoIds = items.filter((item) => item.kind === MEDIA_KINDS.IMAGE).map((item) => item.id);

  const add = (file, replaced) => {
    for (const id of replaced) media.removeMedia(id);
    onAddFiles([file]);
    setOpen(false);
    toast.success('The video is in your post', {
      description: 'Check it in the preview before you publish. Facebook may label AI videos.',
    });
  };

  return (
    <div className={className}>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <Film className="h-3.5 w-3.5" aria-hidden="true" />
        Make a video with Google Flow
      </Button>
      {open && (
        <FlowVideoDialog
          caption={caption}
          pageName={pageName}
          photoIds={photoIds}
          onAdd={add}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
