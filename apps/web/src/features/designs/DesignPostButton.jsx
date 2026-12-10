import { MEDIA_KINDS } from '@socialhub/shared';
import { ImagePlus, LayoutTemplate } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Input } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { cn } from '../../lib/utils.js';
import { canStamp, fetchImage } from '../ai/stamp.js';
import {
  DESIGN_LIMITS,
  DESIGN_SIZES,
  DESIGN_TEMPLATES,
  designBlob,
  designFile,
  templateById,
} from './designTemplates.js';

const BRAND_BACKGROUND = 'brand';
const SIZES = Object.values(DESIGN_SIZES).map((s) => [s.id, `${s.label} ${s.hint}`]);

/** The photo behind a design, as a Blob (a file still on this device, or a stored one). */
async function photoBlob(media, photo) {
  const source = media.getFile?.(photo.id) ?? photo.previewUrl;
  return source instanceof Blob ? source : fetchImage(source);
}

function DesignDialog({ photos, media, colors, kit, onDone, onClose }) {
  const [templateId, setTemplateId] = useState(DESIGN_TEMPLATES[0].id);
  const [fields, setFields] = useState(DESIGN_TEMPLATES[0].example);
  // Until the person types, choosing another template also brings its example text.
  const [edited, setEdited] = useState(false);
  const [sizeId, setSizeId] = useState(DESIGN_SIZES.square.id);
  const [color, setColor] = useState(colors[0]);
  const [background, setBackground] = useState(BRAND_BACKGROUND);
  const stampable = canStamp(kit);
  const [stamp, setStamp] = useState(true);
  const [preview, setPreview] = useState({ key: '', url: null });
  const [busy, setBusy] = useState(false);

  const template = templateById(templateId);
  const photo = photos.find((p) => p.id === background) ?? null;
  const headline = fields.headline.trim();
  const options = {
    template,
    headline,
    details: fields.details.trim(),
    footer: fields.footer.trim(),
    size: DESIGN_SIZES[sizeId],
    color,
    kit,
    stamp: stampable && stamp,
  };

  // A live preview, drawn a moment after the last change (shown only while it matches).
  const previewKey = JSON.stringify([
    templateId,
    headline,
    options.details,
    options.footer,
    sizeId,
    color,
    background,
    options.stamp,
  ]);
  const shown = headline && preview.key === previewKey ? preview.url : null;
  useEffect(() => {
    if (!headline) return undefined;
    let url = null;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const blob = await designBlob({
          ...options,
          photo: photo ? await photoBlob(media, photo) : null,
        });
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPreview({ key: previewKey, url });
      } catch {
        // No preview this time: the next change draws it again.
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
    // previewKey stands for every choice the drawing uses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  const chooseTemplate = (id) => {
    setTemplateId(id);
    if (!edited) setFields(templateById(id).example);
  };
  const setField = (name) => (e) => {
    setEdited(true);
    setFields((current) => ({ ...current, [name]: e.target.value }));
  };

  const add = async () => {
    setBusy(true);
    try {
      const file = await designFile({
        ...options,
        photo: photo ? await photoBlob(media, photo) : null,
      });
      onDone(file);
    } catch (err) {
      toast.error(err?.message || 'The picture could not be made.');
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={busy ? undefined : onClose}
      dismissible={!busy}
      size="lg"
      title="Design a picture"
      description="Pick a design, write your text, and add the picture to your post. It is made on this device in your brand colours."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Close
          </Button>
          <Button disabled={!headline} loading={busy} onClick={add}>
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
            Add to post
          </Button>
        </>
      }
    >
      <div className="grid gap-5 md:grid-cols-[1fr_minmax(0,18rem)]">
        <div className="space-y-4">
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-slate-900 dark:text-white">
              Design
            </legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {DESIGN_TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={t.id === templateId}
                  onClick={() => chooseTemplate(t.id)}
                  className={cn(
                    'rounded-xl border p-2.5 text-left text-sm transition',
                    t.id === templateId
                      ? 'border-brand-500 bg-brand-50/60 dark:border-brand-400 dark:bg-brand-500/10'
                      : 'border-slate-200 hover:border-slate-300 dark:border-white/10',
                  )}
                >
                  <span className="block font-medium text-slate-900 dark:text-white">{t.name}</span>
                  <span className="mt-0.5 block text-xs text-muted">{t.example.headline}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <Input
            label="Headline"
            maxLength={DESIGN_LIMITS.HEADLINE_MAX}
            value={fields.headline}
            onChange={setField('headline')}
          />
          <Input
            label="Details"
            maxLength={DESIGN_LIMITS.DETAILS_MAX}
            value={fields.details}
            onChange={setField('details')}
            hint="Optional, such as what, when or where."
          />
          <Input
            label="Bottom line"
            maxLength={DESIGN_LIMITS.FOOTER_MAX}
            value={fields.footer}
            onChange={setField('footer')}
            hint="Optional, such as how to order or your address."
          />
          {!edited && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              This is example text: change it to your own before you add the picture.
            </p>
          )}
          <SegmentedControl
            label="Shape"
            model="radio"
            size="sm"
            options={SIZES}
            value={sizeId}
            onChange={setSizeId}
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
                  aria-pressed={c === color}
                  aria-label={`Colour ${c}`}
                  onClick={() => setColor(c)}
                  className={cn(
                    'h-8 w-8 rounded-full border border-slate-300 ring-2 ring-offset-2 dark:border-white/20 dark:ring-offset-slate-900',
                    c === color ? 'ring-brand-500' : 'ring-transparent',
                  )}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </fieldset>
          {photos.length > 0 && (
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium text-slate-900 dark:text-white">
                Background
              </legend>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={background === BRAND_BACKGROUND}
                  onClick={() => setBackground(BRAND_BACKGROUND)}
                  className={cn(
                    'h-16 rounded-lg px-3 text-xs font-medium ring-2',
                    background === BRAND_BACKGROUND ? 'ring-brand-500' : 'ring-transparent',
                  )}
                  style={{ backgroundColor: color, color: '#fff' }}
                >
                  Colour only
                </button>
                {photos.map((p, i) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={p.id === background}
                    aria-label={`Photo ${i + 1}: ${p.fileName}`}
                    onClick={() => setBackground(p.id)}
                    className={cn(
                      'h-16 w-16 overflow-hidden rounded-lg ring-2',
                      p.id === background ? 'ring-brand-500' : 'ring-transparent',
                    )}
                  >
                    <img src={p.previewUrl} alt="" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          {stampable && (
            <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={stamp}
                disabled={busy}
                onChange={(e) => setStamp(e.target.checked)}
              />
              <span>
                Add my logo{kit.frame ? ' and frame' : ''}
                <span className="block text-xs text-muted">From your Brand kit.</span>
              </span>
            </label>
          )}
        </div>
        <div className="flex items-start justify-center rounded-xl bg-slate-50 p-3 md:sticky md:top-0 dark:bg-white/[0.03]">
          {shown ? (
            <img
              src={shown}
              alt={`Preview: ${headline}`}
              className="max-h-96 w-full rounded-lg object-contain shadow-sm"
            />
          ) : (
            <p className="py-16 text-center text-sm text-muted">
              {headline ? 'Drawing the preview…' : 'Write a headline to see the picture.'}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}

/**
 * "Design a picture" in the composer's photos section: ready-made designs for an offer,
 * something new, an event, a job opening, a notice or a thank-you, drawn in the browser in the
 * brand colours (or on one of the post's photos) and added to the post like any photo.
 *
 * `media` is the composer's media manager (getFile) and `onAddFiles` its addFiles.
 */
export function DesignPostButton({ items, media, onAddFiles, mediaMax, className }) {
  const { workspace } = useWorkspace();
  const [open, setOpen] = useState(false);
  if (!onAddFiles) return null;
  const kit = workspace.brandKit ?? {};
  const brand = (kit.colors ?? []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  const colors = [...new Set([...brand, '#2263d7', '#111827', '#dc2626', '#059669', '#f59e0b'])];
  const photos = items.filter((item) => item.kind === MEDIA_KINDS.IMAGE && item.previewUrl);
  const full = items.length >= mediaMax;

  const done = (file) => {
    onAddFiles([file]);
    setOpen(false);
    toast.success('The picture is in your post', {
      description: 'Check it in the preview before you publish.',
    });
  };

  return (
    <div className={className}>
      <Button variant="ghost" size="sm" disabled={full} onClick={() => setOpen(true)}>
        <LayoutTemplate className="h-3.5 w-3.5" aria-hidden="true" />
        Design a picture
      </Button>
      {open && (
        <DesignDialog
          photos={photos}
          media={media}
          colors={colors}
          kit={kit}
          onDone={done}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
