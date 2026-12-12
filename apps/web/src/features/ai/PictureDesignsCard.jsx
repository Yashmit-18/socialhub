import {
  AI_PICTURE_DESIGN_LIMITS,
  AI_PICTURE_DESIGN_TYPES,
  AI_PICTURE_MAKERS,
  PERMISSIONS,
} from '@socialhub/shared';
import { ImagePlus, Images, LayoutTemplate, Save, Upload, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { FormError, Select, Textarea } from '../../components/ui/Field.jsx';
import { Spinner } from '../../components/ui/Feedback.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { cn } from '../../lib/utils.js';
import { uploadToLibrary } from '../media/api.js';
import { LibraryThumb } from '../media/LibraryTile.jsx';
import { MediaPickerDialog } from '../media/MediaPicker.jsx';
import { shrinkDesignPicture } from './designPicture.js';
import { usePictureDesigns, useSavePictureDesigns } from './useAi.js';

const L = AI_PICTURE_DESIGN_LIMITS;
const MAX_MB = Math.round(L.DESIGN_MAX_BYTES / (1024 * 1024));

const PICTURE_QUALITY_OPTIONS = [
  { value: 'low', label: 'Low: cheapest, good for trying ideas' },
  { value: 'medium', label: 'Medium: good for most posts' },
  { value: 'high', label: 'High: finest detail, costs the most' },
];

/** What "the server's own picture service" is, in words. */
function serverOption(service) {
  if (service === 'CLOUDFLARE') {
    return {
      title: 'Free pictures (FLUX)',
      hint: 'Free and square only. Follows the signature style you write above, not these designs.',
    };
  }
  if (service === 'GEMINI') {
    return {
      title: 'Google Gemini pictures',
      hint: 'Billed by Google. Follows the signature style you write above, not these designs.',
    };
  }
  return {
    title: 'This site’s picture service',
    hint: 'Not set up on this site yet. Follows the signature style you write above.',
  };
}

function MakerOption({ name, value, checked, disabled, onChange, title, hint, children }) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm transition',
        checked
          ? 'border-brand-500 bg-brand-50/60 dark:border-brand-400 dark:bg-brand-500/10'
          : 'border-slate-200 hover:border-slate-300 dark:border-white/10',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onChange(value)}
        className="mt-0.5 h-4 w-4 accent-brand-600"
      />
      <span className="min-w-0">
        <span className="font-medium text-slate-900 dark:text-white">{title}</span>
        <span className="mt-0.5 block text-xs text-muted">{hint}</span>
        {children}
      </span>
    </label>
  );
}

const plain = (form) =>
  JSON.stringify({
    maker: form.maker,
    quality: form.quality,
    note: form.note.trim(),
    designs: form.designs.map((d) => d.id),
  });

const formOf = (saved) => ({
  maker: saved.maker,
  quality: saved.quality,
  note: saved.note ?? '',
  designs: saved.designs ?? [],
});

/**
 * Brand kit › Picture designs: who makes the workspace's AI pictures (the site's own service, or
 * ChatGPT pictures with the workspace's OpenAI key) and up to four pictures whose design ChatGPT
 * pictures follow. Saved with its own button (it is its own part of the workspace). Pictures
 * added here go into the media library and are kept there.
 */
export function PictureDesignsCard() {
  const { workspace, can } = useWorkspace();
  const usable = can(PERMISSIONS.AI_USE);
  const editable = can(PERMISSIONS.WORKSPACE_UPDATE);
  const query = usePictureDesigns(workspace.id, { enabled: usable });
  const save = useSavePictureDesigns(workspace.id);
  const name = useId();
  const fileInput = useRef(null);
  const [form, setForm] = useState(null);
  const [savedFor, setSavedFor] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState(null);

  if (!usable) return null;
  const saved = query.data;
  // Saved somewhere else meanwhile (or first loaded): show what is saved now.
  if (saved && savedFor !== plain(formOf(saved))) {
    setSavedFor(plain(formOf(saved)));
    setForm(formOf(saved));
  }

  const set = (patch) => {
    setError(null);
    setForm((current) => ({ ...current, ...patch }));
  };
  const dirty = Boolean(form && saved) && plain(form) !== plain(formOf(saved));
  const room = form ? L.DESIGNS_MAX - form.designs.length : 0;
  const busy = save.isPending || uploading;

  const addDesigns = (items) => {
    const fresh = items.filter((item) => !form.designs.some((d) => d.id === item.id));
    set({ designs: [...form.designs, ...fresh].slice(0, L.DESIGNS_MAX) });
  };

  async function upload(files) {
    const chosen = [...files].slice(0, room);
    if (chosen.length === 0) return;
    setUploading(true);
    setError(null);
    const added = [];
    try {
      for (const file of chosen) {
        if (!AI_PICTURE_DESIGN_TYPES.includes(file.type)) {
          throw new Error(`${file.name}: use a JPEG or PNG picture.`);
        }
        const small = await shrinkDesignPicture(file);
        if (small.size > L.DESIGN_MAX_BYTES) {
          throw new Error(`${file.name}: use a picture under ${MAX_MB} MB.`);
        }
        added.push(await uploadToLibrary(workspace.id, small));
      }
    } catch (err) {
      setError(err?.message || 'The picture could not be uploaded.');
    } finally {
      if (added.length) addDesigns(added);
      setUploading(false);
    }
  }

  async function submit() {
    setError(null);
    try {
      await save.mutateAsync({
        maker: form.maker,
        quality: form.quality,
        note: form.note.trim(),
        designs: form.designs.map((d) => d.id),
      });
      toast.success('Picture settings saved', {
        description:
          form.maker === AI_PICTURE_MAKERS.OPENAI
            ? 'New AI pictures are made by ChatGPT and follow your designs.'
            : 'New AI pictures use this site’s picture service.',
      });
    } catch (err) {
      setError(err?.message || 'The picture settings could not be saved.');
    }
  }

  const server = serverOption(saved?.serverService);
  const openai = form?.maker === AI_PICTURE_MAKERS.OPENAI;

  return (
    <Card>
      <CardHeader
        icon={LayoutTemplate}
        title="Picture designs"
        description="Show AI the kind of pictures you want: your own posters or your best posts. ChatGPT pictures copy their look (layout, colours, light and style) every time."
      />
      <CardBody className="space-y-5">
        {query.isError ? (
          <FormError
            message={query.error?.message || 'The picture settings could not be loaded.'}
          />
        ) : !form ? (
          <Spinner label="Loading your picture settings" />
        ) : (
          <>
            <fieldset disabled={!editable || busy} className="space-y-2">
              <legend className="mb-1.5 text-sm font-medium text-slate-900 dark:text-white">
                Who makes your AI pictures
              </legend>
              <MakerOption
                name={name}
                value={AI_PICTURE_MAKERS.SERVER}
                checked={!openai}
                onChange={(maker) => set({ maker })}
                title={server.title}
                hint={server.hint}
              />
              <MakerOption
                name={name}
                value={AI_PICTURE_MAKERS.OPENAI}
                checked={openai}
                disabled={!saved.openaiReady && !openai}
                onChange={(maker) => set({ maker })}
                title="ChatGPT pictures (OpenAI)"
                hint="Made with OpenAI’s GPT Image and your OpenAI key, in every shape, following your designs below. OpenAI bills your account for each picture."
              >
                {!saved.openaiReady && (
                  <span className="mt-1.5 block text-xs font-medium text-amber-700 dark:text-amber-300">
                    {can(PERMISSIONS.AI_PROVIDERS_MANAGE) ? (
                      <>
                        Add your OpenAI key first, in{' '}
                        <Link to={`/w/${workspace.slug}/settings`} className="underline">
                          Settings › AI providers
                        </Link>
                        .
                      </>
                    ) : (
                      'An owner or admin adds the OpenAI key in Settings › AI providers first.'
                    )}
                  </span>
                )}
              </MakerOption>
            </fieldset>

            <section aria-labelledby={`${name}-designs`} className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3
                  id={`${name}-designs`}
                  className="text-sm font-medium text-slate-900 dark:text-white"
                >
                  Your designs{' '}
                  <span className="font-normal text-muted">
                    ({form.designs.length} of {L.DESIGNS_MAX})
                  </span>
                </h3>
                {!openai && form.designs.length > 0 && (
                  <span className="text-xs text-muted">Used only by ChatGPT pictures.</span>
                )}
              </div>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Design pictures">
                {form.designs.map((design) => (
                  <li key={design.id} className="relative min-w-0">
                    <LibraryThumb item={design} />
                    {editable && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          set({ designs: form.designs.filter((d) => d.id !== design.id) })
                        }
                        className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-slate-900/70 text-white hover:bg-slate-900"
                        aria-label={`Remove ${design.fileName} from your designs`}
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </li>
                ))}
                {form.designs.length === 0 && (
                  <li className="col-span-2 flex items-center gap-2 rounded-xl border border-dashed border-slate-300 p-4 text-xs text-muted sm:col-span-4 dark:border-white/15">
                    <Images className="h-4 w-4 shrink-0" aria-hidden="true" />
                    No designs yet. Add 2 or 3 pictures you like: a poster, an advert or a post that
                    looks the way you want.
                  </li>
                )}
              </ul>
              {editable && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInput}
                    type="file"
                    accept={AI_PICTURE_DESIGN_TYPES.join(',')}
                    multiple
                    className="sr-only"
                    aria-label="Upload design pictures"
                    onChange={(e) => {
                      upload(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <Button
                    variant="tonal"
                    size="sm"
                    disabled={room === 0 || busy}
                    loading={uploading}
                    onClick={() => fileInput.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    Upload a picture
                  </Button>
                  <Button
                    variant="tonal"
                    size="sm"
                    disabled={room === 0 || busy}
                    onClick={() => setPicking(true)}
                  >
                    <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                    Choose from library
                  </Button>
                  <span className="text-xs text-muted">JPEG or PNG, under {MAX_MB} MB.</span>
                </div>
              )}
            </section>

            <Textarea
              label="What to copy from your designs (optional)"
              rows={2}
              maxLength={L.NOTE_MAX}
              disabled={!editable || busy}
              placeholder="For example: navy and gold colours, the villa photo on top, a thin gold frame, an elegant premium look"
              value={form.note}
              onChange={(e) => set({ note: e.target.value })}
            />

            {openai && (
              <Select
                label="Picture quality"
                hint="Higher quality takes longer and costs more on your OpenAI bill. You can see each picture’s estimated cost under Settings › AI providers › Usage."
                value={form.quality}
                disabled={!editable || busy}
                onChange={(e) => set({ quality: e.target.value })}
              >
                {PICTURE_QUALITY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            )}

            <p className="text-xs text-muted">
              With ChatGPT pictures, your designs and the picture description are sent to OpenAI
              each time someone creates a picture (it can be switched off for one picture). They
              guide the look only: their words, phone numbers and logos are not copied.
            </p>

            <FormError message={error} />
            {editable && (
              <div className="flex items-center justify-end gap-3">
                {dirty && <span className="text-xs text-muted">Unsaved changes</span>}
                <Button
                  size="sm"
                  loading={save.isPending}
                  disabled={!dirty || uploading}
                  onClick={submit}
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  Save picture settings
                </Button>
              </div>
            )}
          </>
        )}
      </CardBody>
      {picking && form && (
        <MediaPickerDialog
          workspaceId={workspace.id}
          attachedIds={new Set(form.designs.map((d) => d.id))}
          room={room}
          picturesOnly
          title="Choose design pictures"
          description={`Pick pictures whose design new AI pictures should follow. ${room} more ${room === 1 ? 'fits' : 'fit'}.`}
          addLabel={(count) => (count ? `Add ${count} as designs` : 'Add as designs')}
          attachedLabel="Already a design"
          onAdd={(picked) => {
            const fits = picked.filter((item) => AI_PICTURE_DESIGN_TYPES.includes(item.mimeType));
            if (fits.length < picked.length)
              toast.error('Only JPEG and PNG pictures can be designs.');
            addDesigns(fits);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </Card>
  );
}
