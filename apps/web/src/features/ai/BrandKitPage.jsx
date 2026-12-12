import {
  BRAND_KIT_LIMITS,
  BRAND_LOGO_POSITIONS,
  BRAND_LOGO_SIZES,
  PERMISSIONS,
} from '@socialhub/shared';
import { useQueryClient } from '@tanstack/react-query';
import {
  Crop,
  Eye,
  ImageUp,
  MessageSquareQuote,
  Palette,
  Plus,
  Save,
  Stamp,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '../../components/layout/AppShell.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx';
import { FormError, Input, Select, Textarea } from '../../components/ui/Field.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { keys } from '../../lib/queries.js';
import { cn } from '../../lib/utils.js';
import { CopyStyleCard, SearchCard } from './BrandStyleCards.jsx';
import { parseColor } from './colorCode.js';
import { LogoCropDialog } from './LogoCropDialog.jsx';
import { PictureColors } from './PictureColors.jsx';
import { PictureDesignsCard } from './PictureDesignsCard.jsx';
import { WhatsAppCard } from '../whatsapp/WhatsAppCard.jsx';
import { whatsappNumberOk, whatsappOf } from '../whatsapp/whatsapp.js';

const EMPTY = {
  description: '',
  voice: '',
  avoid: '',
  imageStyle: '',
  keywords: '',
  location: '',
  hashtags: '',
  examplePosts: [],
  colors: [],
  consistentLook: true,
  logo: '',
  logoPosition: 'bottom-right',
  logoSize: 'medium',
  frame: false,
};

const POSITION_LABELS = {
  'bottom-right': 'Bottom right',
  'bottom-left': 'Bottom left',
  'top-right': 'Top right',
  'top-left': 'Top left',
};
/** Largest picture the cropper opens; the cropped logo is made small enough to store. */
const LOGO_SOURCE_MAX_BYTES = 10 * 1024 * 1024;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const DEFAULT_COLOR = '#1F326F';

/**
 * The colour code as text, editable by hand. A valid code is applied as it is typed; leaving
 * the box with an invalid one puts the last valid colour back.
 */
function ColorCode({ value, onChange, disabled, label }) {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    // Changed by the picker: show the new code.
    setShown(value);
    setDraft(value);
  }
  const invalid = draft.trim() !== '' && parseColor(draft) === null;
  return (
    <input
      type="text"
      aria-label={label}
      aria-invalid={invalid || undefined}
      value={draft}
      disabled={disabled}
      spellCheck={false}
      maxLength={20}
      onChange={(e) => {
        setDraft(e.target.value);
        const parsed = parseColor(e.target.value);
        if (parsed && parsed !== value) {
          setShown(parsed);
          onChange(parsed);
        }
      }}
      onBlur={() => setDraft(value)}
      className={cn(
        'w-[5.5rem] rounded-md border bg-transparent px-1.5 py-0.5 font-mono text-xs uppercase tabular-nums text-slate-800 focus:outline-none focus:ring-2 dark:text-slate-100',
        invalid
          ? 'border-rose-400 focus:ring-rose-500/20'
          : 'border-transparent hover:border-slate-200 focus:border-brand-500 focus:ring-brand-500/20 dark:hover:border-white/10',
      )}
    />
  );
}

/** Ready-made signature looks, so nobody has to invent the words. */
const STYLE_IDEAS = [
  'Plain cream background, soft warm daylight, minimal and clean, lots of empty space',
  'Pure white studio background, bright even light, product in the centre',
  'Soft pastel background, gentle shadows, airy and friendly',
  'Dark charcoal background, dramatic side light, premium and elegant',
  'Natural wooden table and green plants, warm morning light, cosy',
];

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The logo could not be read.'));
    reader.readAsDataURL(file);
  });
}

const kitOf = (workspace) => ({ ...EMPTY, ...(workspace.brandKit ?? {}) });
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const payloadOf = (kit) => ({
  description: kit.description.trim(),
  voice: kit.voice.trim(),
  avoid: kit.avoid.trim(),
  imageStyle: kit.imageStyle.trim(),
  keywords: kit.keywords.trim(),
  location: kit.location.trim(),
  hashtags: kit.hashtags.trim(),
  examplePosts: kit.examplePosts.map((post) => post.trim()).filter(Boolean),
  colors: kit.colors.map((c) => c.toUpperCase()),
  consistentLook: Boolean(kit.consistentLook),
  logo: kit.logo ?? '',
  logoPosition: kit.logoPosition ?? 'bottom-right',
  logoSize: kit.logoSize ?? 'medium',
  frame: Boolean(kit.frame),
});
const comparable = (kit) => JSON.stringify(payloadOf(kit));

function Check({ checked, disabled, onChange, title, hint }) {
  return (
    <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 accent-brand-600"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        {title}
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
    </label>
  );
}

/**
 * What a stamped picture looks like with this kit: the background in the brand colours, the
 * frame and the logo in its corner and size, plus the style and voice in words. It follows the
 * form as it is edited, before anything is saved.
 */
function BrandPreview({ kit }) {
  const [first, second] = kit.colors;
  // A soft tint of the brand colours (hex + alpha), so the solid frame stands out from it.
  const background = first
    ? `linear-gradient(135deg, ${first}40, ${second ?? first}99)`
    : 'linear-gradient(135deg, #e2e8f0, #f8fafc)';
  const share = BRAND_LOGO_SIZES[kit.logoSize] ?? BRAND_LOGO_SIZES.medium;
  const corner = kit.logoPosition ?? 'bottom-right';
  return (
    <Card className="lg:sticky lg:top-6">
      <CardHeader icon={Eye} title="Preview" description="How your brand shows up." />
      <CardBody className="space-y-4">
        <div
          role="img"
          aria-label="Preview of a stamped picture"
          className="relative aspect-square w-full overflow-hidden rounded-xl shadow-inner"
          style={{
            background,
            boxShadow: kit.frame && first ? `inset 0 0 0 10px ${first}` : undefined,
          }}
        >
          <span className="absolute inset-0 flex items-center justify-center p-6 text-center text-xs font-medium text-slate-700/80 mix-blend-multiply">
            {kit.imageStyle.trim() ? kit.imageStyle.split(',')[0] : 'Your picture'}
          </span>
          {kit.logo && (
            <img
              src={kit.logo}
              alt=""
              className="absolute object-contain"
              style={{
                width: `${share * 100}%`,
                [corner.startsWith('bottom') ? 'bottom' : 'top']: kit.frame ? '7%' : '4%',
                [corner.endsWith('right') ? 'right' : 'left']: kit.frame ? '7%' : '4%',
              }}
            />
          )}
        </div>
        {kit.colors.length > 0 && (
          <div className="flex items-center gap-2" aria-label="Brand colours">
            {kit.colors.map((color, index) => (
              <span
                key={index}
                title={color}
                className="h-6 w-6 rounded-full ring-1 ring-slate-900/10 dark:ring-white/20"
                style={{ background: color }}
              />
            ))}
            <span className="text-xs text-muted">{kit.colors.join(' · ')}</span>
          </div>
        )}
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="text-xs font-medium text-muted">Writes like</dt>
            <dd className="text-slate-800 dark:text-slate-100">
              {kit.voice.trim() || 'No tone of voice yet'}
            </dd>
          </div>
          {kit.examplePosts.some((post) => post.trim()) && (
            <div>
              <dt className="text-xs font-medium text-muted">Copies the style of</dt>
              <dd className="text-slate-800 dark:text-slate-100">
                {plural(kit.examplePosts.filter((post) => post.trim()).length, 'example post')}
              </dd>
            </div>
          )}
          {kit.hashtags.trim() && (
            <div>
              <dt className="text-xs font-medium text-muted">Always adds</dt>
              <dd className="break-words text-slate-800 dark:text-slate-100">{kit.hashtags}</dd>
            </div>
          )}
          {kit.avoid.trim() && (
            <div>
              <dt className="text-xs font-medium text-muted">Never says</dt>
              <dd className="text-slate-800 dark:text-slate-100">{kit.avoid}</dd>
            </div>
          )}
        </dl>
      </CardBody>
    </Card>
  );
}

/**
 * Brand kit page: what every AI feature uses so posts and images look and sound alike. The
 * signature style and colours go into every AI image (with one fixed seed for the same look
 * every time), the logo and frame can be stamped on pictures, and the description, voice and
 * words to avoid go into every AI text. Owners and admins change it; everyone sees it.
 */
export default function BrandKitPage() {
  const { workspace, can } = useWorkspace();
  const editable = can(PERMISSIONS.WORKSPACE_UPDATE);
  const queryClient = useQueryClient();
  const saved = kitOf(workspace);
  const [kit, setKit] = useState(saved);
  const [savedFor, setSavedFor] = useState(comparable(saved));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [newColor, setNewColor] = useState('');
  const [colorError, setColorError] = useState(null);
  /** The picture open in the crop dialog (a data URL), or null. */
  const [cropSource, setCropSource] = useState(null);
  // WhatsApp enquiries: saved with the same button, as its own part of the workspace.
  const savedWhatsapp = whatsappOf(workspace);
  const [whatsapp, setWhatsapp] = useState(savedWhatsapp);
  const [whatsappSavedFor, setWhatsappSavedFor] = useState(JSON.stringify(savedWhatsapp));

  // Saved somewhere else meanwhile: show what is saved now.
  if (savedFor !== comparable(saved)) {
    setSavedFor(comparable(saved));
    setKit(saved);
  }
  if (whatsappSavedFor !== JSON.stringify(savedWhatsapp)) {
    setWhatsappSavedFor(JSON.stringify(savedWhatsapp));
    setWhatsapp(savedWhatsapp);
  }
  const kitDirty = comparable(kit) !== comparable(saved);
  const whatsappDirty = JSON.stringify(whatsapp) !== JSON.stringify(savedWhatsapp);
  const dirty = kitDirty || whatsappDirty;
  const valid = whatsappNumberOk(whatsapp.number);
  const set = (patch) => {
    setError(null);
    setKit((current) => ({ ...current, ...patch }));
  };
  const setWhatsappPart = (patch) => {
    setError(null);
    setWhatsapp((current) => ({ ...current, ...patch }));
  };

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await api.patch(`/workspaces/${workspace.id}`, {
        ...(kitDirty || !whatsappDirty ? { brandKit: payloadOf(kit) } : {}),
        ...(whatsappDirty ? { whatsapp } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: keys.workspaces });
      if (kitDirty || !whatsappDirty) {
        toast.success('Brand kit saved', {
          description: 'Every new AI image and text now follows it.',
        });
      } else {
        toast.success('WhatsApp link saved', {
          description: 'Add it to a post with one click, under the caption.',
        });
      }
    } catch (err) {
      setError(err.message || 'The brand kit could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Brand kit"
        description="Your signature look and voice. AI images get the same style and background, pictures can carry your logo, and AI texts sound like you."
        actions={
          editable && (
            <div className="flex items-center gap-3">
              {dirty && <span className="text-xs text-muted">Unsaved changes</span>}
              <Button loading={saving} disabled={!dirty || !valid} onClick={save}>
                <Save className="h-4 w-4" aria-hidden="true" />
                Save brand kit
              </Button>
            </div>
          )
        }
      />
      {!editable && (
        <p className="mb-4 text-sm text-muted">
          Only owners and admins can change the brand kit. Every AI feature already uses it.
        </p>
      )}
      <FormError message={error} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div className="space-y-6">
          <Card>
            <CardHeader
              icon={Palette}
              title="Signature look"
              description="Added to every image you create with AI, so they all match."
            />
            <CardBody className="space-y-4">
              <Textarea
                label="Signature style and background"
                rows={2}
                maxLength={BRAND_KIT_LIMITS.IMAGE_STYLE_MAX}
                disabled={!editable}
                placeholder="For example: plain cream background, soft warm daylight, minimal and clean"
                value={kit.imageStyle}
                onChange={(e) => set({ imageStyle: e.target.value })}
              />
              {editable && (
                <div className="flex flex-wrap gap-1.5" aria-label="Style ideas">
                  {STYLE_IDEAS.map((idea) => (
                    <button
                      key={idea}
                      type="button"
                      onClick={() => set({ imageStyle: idea })}
                      className={cn(
                        'rounded-full border px-3 py-1 text-xs transition',
                        kit.imageStyle === idea
                          ? 'border-brand-500 bg-brand-50 text-brand-800 dark:bg-brand-500/15 dark:text-brand-200'
                          : 'border-slate-200 text-slate-700 hover:border-brand-300 hover:bg-brand-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-brand-500/10',
                      )}
                    >
                      {idea.split(',')[0]}
                    </button>
                  ))}
                </div>
              )}
              <div>
                <p className="mb-1.5 text-sm font-medium text-slate-900 dark:text-white">
                  Brand colours <span className="font-normal text-muted">(up to 3)</span>
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {kit.colors.map((color, index) => (
                    <span
                      // Colours can repeat while being chosen; their place is their identity.
                      key={index}
                      className="flex items-center gap-1.5 rounded-lg border border-slate-200 py-1 pr-1.5 pl-1 dark:border-white/10"
                    >
                      <input
                        type="color"
                        aria-label={`Brand colour ${index + 1}`}
                        value={color}
                        disabled={!editable}
                        onChange={(e) =>
                          set({
                            colors: kit.colors.map((c, i) =>
                              i === index ? e.target.value.toUpperCase() : c,
                            ),
                          })
                        }
                        className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent p-0"
                      />
                      <ColorCode
                        label={`Colour code ${index + 1}`}
                        value={color}
                        disabled={!editable}
                        onChange={(next) =>
                          set({ colors: kit.colors.map((c, i) => (i === index ? next : c)) })
                        }
                      />
                      {editable && (
                        <button
                          type="button"
                          aria-label={`Remove colour ${color}`}
                          onClick={() => set({ colors: kit.colors.filter((_, i) => i !== index) })}
                          className="rounded p-0.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </span>
                  ))}
                  {editable && kit.colors.length < BRAND_KIT_LIMITS.COLORS_MAX && (
                    <form
                      className="flex items-center gap-1.5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const typed = newColor.trim();
                        const parsed = typed ? parseColor(typed) : DEFAULT_COLOR;
                        if (!parsed) {
                          setColorError(
                            'Type a colour like #1A2B3C, 1A2B3C, #ABC or rgb(26, 43, 60).',
                          );
                          return;
                        }
                        setColorError(null);
                        setNewColor('');
                        set({ colors: [...kit.colors, parsed] });
                      }}
                    >
                      <input
                        type="text"
                        aria-label="New colour code"
                        placeholder="#1A2B3C"
                        spellCheck={false}
                        maxLength={20}
                        value={newColor}
                        onChange={(e) => {
                          setNewColor(e.target.value);
                          setColorError(null);
                        }}
                        className="h-8 w-28 rounded-lg border border-slate-200 bg-white px-2 font-mono text-xs uppercase text-slate-800 placeholder:normal-case placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-100"
                      />
                      {parseColor(newColor) && (
                        <span
                          aria-hidden="true"
                          className="h-5 w-5 rounded-full ring-1 ring-slate-900/10 dark:ring-white/20"
                          style={{ background: parseColor(newColor) }}
                        />
                      )}
                      <Button type="submit" variant="secondary" size="sm">
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        Add colour
                      </Button>
                    </form>
                  )}
                </div>
                {colorError ? (
                  <p
                    role="alert"
                    className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400"
                  >
                    {colorError}
                  </p>
                ) : (
                  editable && (
                    <p className="mt-1.5 text-xs text-muted">
                      Pick a colour, or type its code: #1A2B3C, #ABC or rgb(26, 43, 60). Leave the
                      box empty to add a default colour.
                    </p>
                  )
                )}
                {editable && (
                  <div className="mt-2">
                    <PictureColors
                      colors={kit.colors}
                      onAdd={(color) => set({ colors: [...kit.colors, color] })}
                    />
                  </div>
                )}
              </div>
              <Check
                checked={Boolean(kit.consistentLook)}
                disabled={!editable}
                onChange={(consistentLook) => set({ consistentLook })}
                title="Same look every time"
                hint="Uses one fixed setting for the free image service, so your images come out alike."
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              icon={Stamp}
              title="Logo and frame"
              description="Stamped on pictures when you choose “Add my logo”, so every image carries the same signature."
            />
            <CardBody className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                {kit.logo ? (
                  <img
                    src={kit.logo}
                    alt="Your logo"
                    className="h-16 max-w-36 rounded-lg border border-slate-200 bg-white object-contain p-1.5 dark:border-white/10"
                  />
                ) : (
                  <span className="flex h-16 w-28 items-center justify-center rounded-lg border border-dashed border-slate-300 text-xs text-muted dark:border-white/15">
                    No logo yet
                  </span>
                )}
                {editable && (
                  <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 text-sm font-medium text-slate-800 hover:bg-slate-50 dark:border-white/10 dark:text-slate-100 dark:hover:bg-white/5">
                    <ImageUp className="h-4 w-4" aria-hidden="true" />
                    {kit.logo ? 'Replace logo' : 'Upload logo'}
                    <input
                      type="file"
                      accept={LOGO_TYPES.join(',')}
                      className="sr-only"
                      aria-label="Logo file"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        if (!LOGO_TYPES.includes(file.type)) {
                          setError(
                            'Use a PNG, JPEG or WebP logo. A PNG with a transparent background looks best.',
                          );
                          return;
                        }
                        if (file.size > LOGO_SOURCE_MAX_BYTES) {
                          setError(
                            'The picture is larger than 10 MB. Use a smaller version of it.',
                          );
                          return;
                        }
                        setError(null);
                        try {
                          setCropSource(await readAsDataUrl(file));
                        } catch (err) {
                          setError(err.message);
                        }
                      }}
                    />
                  </label>
                )}
                {editable && kit.logo && (
                  <Button variant="secondary" size="sm" onClick={() => setCropSource(kit.logo)}>
                    <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                    Crop or move
                  </Button>
                )}
                {editable && kit.logo && (
                  <Button variant="ghost" size="sm" onClick={() => set({ logo: '' })}>
                    Remove logo
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted">
                PNG, JPEG or WebP up to 10 MB. You crop and place it before it is used; a PNG with a
                transparent background looks best.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Select
                  label="Logo position"
                  value={kit.logoPosition}
                  disabled={!editable}
                  onChange={(e) => set({ logoPosition: e.target.value })}
                >
                  {BRAND_LOGO_POSITIONS.map((position) => (
                    <option key={position} value={position}>
                      {POSITION_LABELS[position]}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Logo size"
                  value={kit.logoSize}
                  disabled={!editable}
                  onChange={(e) => set({ logoSize: e.target.value })}
                >
                  <option value="small">Small</option>
                  <option value="medium">Medium</option>
                  <option value="large">Large</option>
                </Select>
              </div>
              <Check
                checked={Boolean(kit.frame)}
                disabled={!editable || kit.colors.length === 0}
                onChange={(frame) => set({ frame })}
                title="Add a frame in my first brand colour"
                hint={kit.colors.length === 0 ? 'Add a brand colour first.' : null}
              />
            </CardBody>
          </Card>

          <PictureDesignsCard />

          <CopyStyleCard kit={kit} set={set} editable={editable} />

          <Card>
            <CardHeader
              icon={MessageSquareQuote}
              title="Brand voice"
              description="Used by every AI writing button (Improve with AI, post ideas, Plan my week, review posts and group versions), so every text sounds like you."
            />
            <CardBody className="space-y-4">
              <Textarea
                label="About your business"
                rows={2}
                maxLength={BRAND_KIT_LIMITS.DESCRIPTION_MAX}
                disabled={!editable}
                placeholder="For example: family bakery in Pune since 1998, fresh bread and cakes every morning"
                value={kit.description}
                onChange={(e) => set({ description: e.target.value })}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <Input
                  label="Tone of voice"
                  maxLength={BRAND_KIT_LIMITS.VOICE_MAX}
                  disabled={!editable}
                  placeholder="Warm, friendly and simple"
                  value={kit.voice}
                  onChange={(e) => set({ voice: e.target.value })}
                />
                <Input
                  label="Words or topics to avoid"
                  maxLength={BRAND_KIT_LIMITS.AVOID_MAX}
                  disabled={!editable}
                  placeholder="cheap, discount, competitor names"
                  value={kit.avoid}
                  onChange={(e) => set({ avoid: e.target.value })}
                />
              </div>
              <p className="text-xs text-muted">
                Sent with AI requests to the AI service your workspace uses, only when someone
                presses an AI button.
              </p>
            </CardBody>
          </Card>
          <SearchCard kit={kit} set={set} editable={editable} />
          <WhatsAppCard
            value={whatsapp}
            onChange={setWhatsappPart}
            editable={editable}
            posterPhone={workspace.propertyPoster?.phone ?? ''}
          />
        </div>

        <BrandPreview kit={kit} />
      </div>
      {cropSource && (
        <LogoCropDialog
          key={cropSource}
          source={cropSource}
          onClose={() => setCropSource(null)}
          onApply={(logo) => {
            setCropSource(null);
            set({ logo });
          }}
        />
      )}
    </>
  );
}
