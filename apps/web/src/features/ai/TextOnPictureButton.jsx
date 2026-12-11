import { MEDIA_KINDS } from '@socialhub/shared';
import { Type } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Input } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { cn } from '../../lib/utils.js';
import {
  TEXT_LAYOUTS,
  TEXT_OVERLAY_MAX,
  textOverlayFile,
  textColorFor,
  textOverlayImage,
} from './textOverlay.js';
import { fetchImage } from './stamp.js';

const LAYOUTS = [
  [TEXT_LAYOUTS.TOP, 'Top bar'],
  [TEXT_LAYOUTS.BOTTOM, 'Bottom bar'],
  [TEXT_LAYOUTS.CENTER, 'Middle'],
];

function TextDialog({ photos, media, colors, onDone, onClose }) {
  const [photoId, setPhotoId] = useState(photos[0].id);
  const [text, setText] = useState('');
  const [layout, setLayout] = useState(TEXT_LAYOUTS.BOTTOM);
  const [background, setBackground] = useState(colors[0]);
  // The preview of the current choices (shown only while it matches them).
  const [preview, setPreview] = useState({ key: '', url: null });
  const [busy, setBusy] = useState(false);
  const photo = photos.find((p) => p.id === photoId) ?? photos[0];
  const source = media.getFile?.(photo.id) ?? photo.previewUrl;
  const trimmed = text.trim();
  const options = { text: trimmed, layout, background, color: textColorFor(background) };

  // A live preview, drawn a moment after the person stops typing.
  const previewKey = `${photo.id}|${trimmed}|${layout}|${background}`;
  const shown = trimmed && preview.key === previewKey ? preview.url : null;
  useEffect(() => {
    if (!trimmed) return undefined;
    let url = null;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const blob = await textOverlayImage(
          source instanceof Blob ? source : await fetchImage(source),
          { text: trimmed, layout, background, color: textColorFor(background) },
        );
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPreview({ key: previewKey, url });
      } catch {
        // No preview: the picture itself is shown.
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [trimmed, layout, background, source, previewKey]);

  const apply = async () => {
    setBusy(true);
    try {
      const file = await textOverlayFile(source, options, photo.fileName);
      onDone(photo.id, file);
    } catch (err) {
      toast.error(err?.message || 'The text could not be added.');
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={busy ? undefined : onClose}
      dismissible={!busy}
      size="lg"
      title="Text on a picture"
      description="Add a short headline, such as an offer. The picture with the text replaces the original in this post."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Close
          </Button>
          <Button disabled={!trimmed} loading={busy} onClick={apply}>
            <Type className="h-4 w-4" aria-hidden="true" />
            Put the text on the picture
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {photos.length > 1 && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-slate-900 dark:text-white">
              Picture
            </legend>
            <div className="flex flex-wrap gap-2">
              {photos.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={p.id === photo.id}
                  aria-label={`Picture ${i + 1}: ${p.fileName}`}
                  onClick={() => setPhotoId(p.id)}
                  className={cn(
                    'h-16 w-16 overflow-hidden rounded-lg ring-2',
                    p.id === photo.id ? 'ring-brand-500' : 'ring-transparent',
                  )}
                >
                  <img src={p.previewUrl} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          </fieldset>
        )}
        <Input
          label="Text"
          maxLength={TEXT_OVERLAY_MAX}
          placeholder="For example: 50% OFF this weekend"
          value={text}
          onChange={(e) => setText(e.target.value)}
          hint={`Short is best: at most ${TEXT_OVERLAY_MAX} characters.`}
        />
        <SegmentedControl
          label="Where"
          model="radio"
          size="sm"
          options={LAYOUTS}
          value={layout}
          onChange={setLayout}
        />
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-slate-900 dark:text-white">
            Colour
          </legend>
          <div className="flex flex-wrap gap-2">
            {colors.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={c === background}
                aria-label={`Colour ${c}`}
                onClick={() => setBackground(c)}
                className={cn(
                  'h-8 w-8 rounded-full border border-slate-300 ring-2 ring-offset-2 dark:border-white/20 dark:ring-offset-slate-900',
                  c === background ? 'ring-brand-500' : 'ring-transparent',
                )}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </fieldset>
        <div className="flex justify-center rounded-xl bg-slate-50 p-3 dark:bg-white/[0.03]">
          <img
            src={shown ?? photo.previewUrl}
            alt={shown ? `Preview with the text: ${trimmed}` : 'The picture'}
            className="max-h-80 rounded-lg object-contain"
          />
        </div>
      </div>
    </Modal>
  );
}

/**
 * "Add text to a picture" in the composer's photos section: draws a headline on one photo in
 * the browser; the new picture replaces the original and is uploaded like any photo.
 *
 * `media` is the composer's media manager (getFile, removeMedia) and `onAddFiles` its addFiles.
 */
export function TextOnPictureButton({ items, media, onAddFiles, className }) {
  const { workspace } = useWorkspace();
  const [open, setOpen] = useState(false);
  const photos = items.filter((item) => item.kind === MEDIA_KINDS.IMAGE && item.previewUrl);
  if (!onAddFiles || photos.length === 0) return null;
  const brand = (workspace.brandKit?.colors ?? []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  // After the brand colours: sapphire navy, charcoal, white and champagne gold.
  const colors = [...new Set([...brand, '#1f326f', '#111827', '#ffffff', '#d4a85a'])];

  const done = (oldId, file) => {
    media.removeMedia(oldId);
    onAddFiles([file]);
    setOpen(false);
    toast.success('The text is on the picture', {
      description: 'The new picture replaces the original in this post.',
    });
  };

  return (
    <div className={className}>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <Type className="h-3.5 w-3.5" aria-hidden="true" />
        Add text to a picture
      </Button>
      {open && (
        <TextDialog
          photos={photos}
          media={media}
          colors={colors}
          onDone={done}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
