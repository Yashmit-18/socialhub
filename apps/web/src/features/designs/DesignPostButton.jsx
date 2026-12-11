import { MEDIA_KINDS, PERMISSIONS } from '@socialhub/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ImagePlus, LayoutTemplate } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Input } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { SegmentedControl } from '../../components/ui/SegmentedControl.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { keys } from '../../lib/queries.js';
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
import { PropertyPosterFields } from './PropertyPosterFields.jsx';
import {
  PROPERTY_ACCENT,
  PROPERTY_DARK,
  PROPERTY_DESIGN,
  canDrawPoster,
  detailsOfForm,
  formOfDetails,
  propertyPosterBlob,
  propertyPosterFile,
  sameDetails,
  savedPropertyDetails,
  startingDetails,
} from './propertyPoster.js';

const BRAND_BACKGROUND = 'brand';
const SIZES = Object.values(DESIGN_SIZES).map((s) => [s.id, `${s.label} ${s.hint}`]);
const unique = (list) => [...new Set(list.filter(Boolean).map((c) => c.toUpperCase()))];

/** The photo behind a design, as a Blob (a file still on this device, or a stored one). */
async function photoBlob(media, photo) {
  const source = media.getFile?.(photo.id) ?? photo.previewUrl;
  return source instanceof Blob ? source : fetchImage(source);
}

function Swatches({ legend, label, colors, value, onChange }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium text-slate-900 dark:text-white">
        {legend}
      </legend>
      <div className="flex flex-wrap gap-2">
        {colors.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={c === value}
            aria-label={`${label} ${c}`}
            onClick={() => onChange(c)}
            className={cn(
              'h-8 w-8 rounded-full border border-slate-300 ring-2 ring-offset-2 dark:border-white/20 dark:ring-offset-slate-900',
              c === value ? 'ring-brand-500' : 'ring-transparent',
            )}
            style={{ backgroundColor: c }}
          />
        ))}
      </div>
    </fieldset>
  );
}

function DesignCard({ name, hint, pressed, onClick }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'rounded-xl border p-2.5 text-left text-sm transition',
        pressed
          ? 'border-brand-500 bg-brand-50/60 dark:border-brand-400 dark:bg-brand-500/10'
          : 'border-slate-200 hover:border-slate-300 dark:border-white/10',
      )}
    >
      <span className="block font-medium text-slate-900 dark:text-white">{name}</span>
      <span className="mt-0.5 block text-xs text-muted">{hint}</span>
    </button>
  );
}

function DesignDialog({ photos, media, colors, brand, kit, canSave, onDone, onClose }) {
  const { workspace } = useWorkspace();
  const queryClient = useQueryClient();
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

  // "Property poster": its own words (saved ones first), two colours and the logo in the crest.
  const saved = useMemo(() => savedPropertyDetails(workspace), [workspace]);
  const [propertyForm, setPropertyForm] = useState(() => formOfDetails(startingDetails(workspace)));
  const [propertyEdited, setPropertyEdited] = useState(Boolean(saved));
  const darkColors = unique([...brand, PROPERTY_DARK, '#111827', '#14532D', '#7F1D1D']);
  const accentColors = unique([...brand.slice(1), PROPERTY_ACCENT, '#A8A9AD', '#B76E79']);
  const [dark, setDark] = useState(darkColors[0]);
  const [accent, setAccent] = useState(accentColors[0]);
  const [showLogo, setShowLogo] = useState(true);
  const [remember, setRemember] = useState(true);
  const property = templateId === PROPERTY_DESIGN.id;
  const propertyDetails = useMemo(() => detailsOfForm(propertyForm), [propertyForm]);

  const template = templateById(templateId);
  const photo = photos.find((p) => p.id === background) ?? null;
  const headline = property
    ? propertyDetails.headline || propertyDetails.headlineAccent
    : fields.headline.trim();
  const ready = property ? canDrawPoster(propertyDetails) : Boolean(headline);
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
  const propertyOptions = {
    details: propertyDetails,
    size: DESIGN_SIZES[sizeId],
    dark,
    accent,
    logo: showLogo ? (kit.logo ?? '') : '',
  };
  const draw = (picture) =>
    property
      ? propertyPosterBlob({ ...propertyOptions, photo: picture })
      : designBlob({ ...options, photo: picture });

  // A live preview, drawn a moment after the last change (shown only while it matches).
  const previewKey = JSON.stringify(
    property
      ? [templateId, propertyDetails, sizeId, dark, accent, background, propertyOptions.logo.length]
      : [
          templateId,
          headline,
          options.details,
          options.footer,
          sizeId,
          color,
          background,
          options.stamp,
        ],
  );
  const shown = ready && preview.key === previewKey ? preview.url : null;
  useEffect(() => {
    if (!ready) return undefined;
    let url = null;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const blob = await draw(photo ? await photoBlob(media, photo) : null);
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
    if (id === PROPERTY_DESIGN.id) {
      // A property poster is made on a photo of the property when the post has one.
      if (background === BRAND_BACKGROUND && photos[0]) setBackground(photos[0].id);
    } else if (!edited) {
      setFields(templateById(id).example);
    }
  };
  const setField = (name) => (e) => {
    setEdited(true);
    setFields((current) => ({ ...current, [name]: e.target.value }));
  };
  const changeProperty = (patch) => {
    setPropertyEdited(true);
    setPropertyForm((current) => ({ ...current, ...patch }));
  };

  /** Saves the poster details for the next poster; a failure does not stop the picture. */
  const rememberDetails = async () => {
    if (!canSave || !remember || sameDetails(propertyDetails, saved)) return;
    try {
      await api.patch(`/workspaces/${workspace.id}`, { propertyPoster: propertyDetails });
      await queryClient.invalidateQueries({ queryKey: keys.workspaces });
    } catch (err) {
      toast.error('Your poster details could not be saved', {
        description: err?.message || 'The picture is still added to your post.',
      });
    }
  };

  const add = async () => {
    setBusy(true);
    try {
      const picture = photo ? await photoBlob(media, photo) : null;
      if (property) {
        const file = await propertyPosterFile({ ...propertyOptions, photo: picture });
        await rememberDetails();
        onDone(file, { onPhoto: Boolean(picture) });
        return;
      }
      onDone(await designFile({ ...options, photo: picture }));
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
          <Button disabled={!ready} loading={busy} onClick={add}>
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
                <DesignCard
                  key={t.id}
                  name={t.name}
                  hint={t.example.headline}
                  pressed={t.id === templateId}
                  onClick={() => chooseTemplate(t.id)}
                />
              ))}
              <DesignCard
                name={PROPERTY_DESIGN.name}
                hint={PROPERTY_DESIGN.hint}
                pressed={property}
                onClick={() => chooseTemplate(PROPERTY_DESIGN.id)}
              />
            </div>
          </fieldset>
          {property ? (
            <>
              <PropertyPosterFields form={propertyForm} onChange={changeProperty} disabled={busy} />
              {!propertyEdited && (
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  This is example text: change it to your own project’s details, and add your phone
                  number and address, before you add the picture.
                </p>
              )}
            </>
          ) : (
            <>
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
            </>
          )}
          <SegmentedControl
            label="Shape"
            model="radio"
            size="sm"
            options={SIZES}
            value={sizeId}
            onChange={setSizeId}
          />
          {property ? (
            <>
              <Swatches
                legend="Main colour"
                label="Main colour"
                colors={darkColors}
                value={dark}
                onChange={setDark}
              />
              <Swatches
                legend="Accent colour"
                label="Accent colour"
                colors={accentColors}
                value={accent}
                onChange={setAccent}
              />
            </>
          ) : (
            <Swatches
              legend="Colour"
              label="Colour"
              colors={colors}
              value={color}
              onChange={setColor}
            />
          )}
          {photos.length > 0 ? (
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
                  style={{ backgroundColor: property ? dark : color, color: '#fff' }}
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
          ) : (
            property && (
              <p className="text-xs text-muted">
                Tip: add a photo of the property to the post first (for example with{' '}
                <strong>Create image with AI</strong>), then choose it here as the background.
              </p>
            )
          )}
          {property
            ? kit.logo && (
                <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-brand-600"
                    checked={showLogo}
                    disabled={busy}
                    onChange={(e) => setShowLogo(e.target.checked)}
                  />
                  <span>
                    Show my logo at the top
                    <span className="block text-xs text-muted">From your Brand kit.</span>
                  </span>
                </label>
              )
            : stampable && (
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
          {property && canSave && (
            <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={remember}
                disabled={busy}
                onChange={(e) => setRemember(e.target.checked)}
              />
              <span>
                Remember these details for the next poster
                <span className="block text-xs text-muted">
                  Saved for everyone in this workspace when you add the picture.
                </span>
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
              {ready ? 'Drawing the preview…' : 'Write a headline to see the picture.'}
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
 * brand colours (or on one of the post's photos) and added to the post like any photo. The
 * "Property poster" is a real-estate advert whose details the workspace can save once.
 *
 * `media` is the composer's media manager (getFile) and `onAddFiles` its addFiles.
 */
export function DesignPostButton({ items, media, onAddFiles, mediaMax, className }) {
  const { workspace, can } = useWorkspace();
  const [open, setOpen] = useState(false);
  if (!onAddFiles) return null;
  const kit = workspace.brandKit ?? {};
  const brand = (kit.colors ?? []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  // After the brand colours, premium defaults: sapphire navy, charcoal, burgundy, forest green
  // and champagne gold.
  const colors = [...new Set([...brand, '#1f326f', '#111827', '#7f1d1d', '#14532d', '#d4a85a'])];
  const photos = items.filter((item) => item.kind === MEDIA_KINDS.IMAGE && item.previewUrl);
  const full = items.length >= mediaMax;

  const done = (file, { onPhoto = false } = {}) => {
    onAddFiles([file]);
    setOpen(false);
    toast.success('The picture is in your post', {
      description: onPhoto
        ? 'Check it in the preview before you publish. The plain photo is still in the post: remove it if you only want the poster.'
        : 'Check it in the preview before you publish.',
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
          brand={brand}
          kit={kit}
          canSave={can(PERMISSIONS.WORKSPACE_UPDATE)}
          onDone={done}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
