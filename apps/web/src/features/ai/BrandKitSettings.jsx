import { BRAND_KIT_LIMITS, BRAND_LOGO_POSITIONS, PERMISSIONS } from '@socialhub/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ImageUp, Palette, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardBody, CardFooter, CardHeader } from '../../components/ui/Card.jsx';
import { FormError, Input, Select, Textarea } from '../../components/ui/Field.jsx';
import { useWorkspace } from '../../context/WorkspaceContext.jsx';
import { api } from '../../lib/api.js';
import { keys } from '../../lib/queries.js';

const EMPTY = {
  description: '',
  voice: '',
  avoid: '',
  imageStyle: '',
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
/** A logo file this large still fits the brand kit once encoded. */
const LOGO_MAX_BYTES = 100 * 1024;

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The logo could not be read.'));
    reader.readAsDataURL(file);
  });
}

/** Ready-made signature looks, so nobody has to invent the words. */
const STYLE_IDEAS = [
  'Plain cream background, soft warm daylight, minimal and clean, lots of empty space',
  'Pure white studio background, bright even light, product in the centre',
  'Soft pastel background, gentle shadows, airy and friendly',
  'Dark charcoal background, dramatic side light, premium and elegant',
  'Natural wooden table and green plants, warm morning light, cosy',
];

const kitOf = (workspace) => ({ ...EMPTY, ...(workspace.brandKit ?? {}) });
const comparable = (kit) =>
  JSON.stringify({
    description: kit.description.trim(),
    voice: kit.voice.trim(),
    avoid: kit.avoid.trim(),
    imageStyle: kit.imageStyle.trim(),
    colors: kit.colors.map((c) => c.toUpperCase()),
    consistentLook: Boolean(kit.consistentLook),
    logo: kit.logo ?? '',
    logoPosition: kit.logoPosition ?? 'bottom-right',
    logoSize: kit.logoSize ?? 'medium',
    frame: Boolean(kit.frame),
  });

/**
 * Settings › Brand kit: what every AI feature uses so posts and images look and sound alike.
 * The signature style and colours go into every AI image (with one fixed seed for the same look
 * every time); the description, voice and words to avoid go into every AI text. Owners and
 * admins change it; everyone sees it.
 */
export function BrandKitSettings() {
  const { workspace, can } = useWorkspace();
  const editable = can(PERMISSIONS.WORKSPACE_UPDATE);
  const queryClient = useQueryClient();
  const saved = kitOf(workspace);
  const [kit, setKit] = useState(saved);
  const [savedFor, setSavedFor] = useState(comparable(saved));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  // Saved somewhere else meanwhile: show what is saved now.
  if (savedFor !== comparable(saved)) {
    setSavedFor(comparable(saved));
    setKit(saved);
  }
  const dirty = comparable(kit) !== comparable(saved);
  const set = (patch) => {
    setError(null);
    setKit((current) => ({ ...current, ...patch }));
  };

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await api.patch(`/workspaces/${workspace.id}`, {
        brandKit: {
          description: kit.description.trim(),
          voice: kit.voice.trim(),
          avoid: kit.avoid.trim(),
          imageStyle: kit.imageStyle.trim(),
          colors: kit.colors,
          consistentLook: Boolean(kit.consistentLook),
          logo: kit.logo ?? '',
          logoPosition: kit.logoPosition ?? 'bottom-right',
          logoSize: kit.logoSize ?? 'medium',
          frame: Boolean(kit.frame),
        },
      });
      await queryClient.invalidateQueries({ queryKey: keys.workspaces });
      toast.success('Brand kit saved', {
        description: 'Every new AI image and text now follows it.',
      });
    } catch (err) {
      setError(err.message || 'The brand kit could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader
        icon={Palette}
        title="Brand kit"
        description="Your signature look and voice. Every AI image gets the same style and background, and every AI text sounds like you."
      />
      <CardBody className="space-y-5">
        <FormError message={error} />
        <section className="space-y-3" aria-label="Images">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">AI images</h3>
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
                  className="rounded-full border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:border-brand-300 hover:bg-brand-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-brand-500/10"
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
                  className="flex items-center gap-1 rounded-lg border border-slate-200 p-1 dark:border-white/10"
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
                  <span className="text-xs tabular-nums text-muted">{color}</span>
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
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => set({ colors: [...kit.colors, '#6366F1'] })}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add colour
                </Button>
              )}
            </div>
          </div>
          <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-brand-600"
              checked={Boolean(kit.consistentLook)}
              disabled={!editable}
              onChange={(e) => set({ consistentLook: e.target.checked })}
            />
            <span>
              Same look every time
              <span className="block text-xs text-muted">
                Uses one fixed setting for the free image service, so your images come out alike.
              </span>
            </span>
          </label>
        </section>

        <section className="space-y-3" aria-label="Logo and frame">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Logo and frame</h3>
          <p className="text-xs text-muted">
            Stamped on your pictures when you choose “Add my logo”, so every image carries the same
            signature.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {kit.logo ? (
              <img
                src={kit.logo}
                alt="Your logo"
                className="h-14 max-w-32 rounded-lg border border-slate-200 bg-white object-contain p-1 dark:border-white/10"
              />
            ) : (
              <span className="text-sm text-muted">No logo yet.</span>
            )}
            {editable && (
              <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-white/10 dark:text-slate-100 dark:hover:bg-white/5">
                <ImageUp className="h-3.5 w-3.5" aria-hidden="true" />
                {kit.logo ? 'Replace logo' : 'Upload logo'}
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  className="sr-only"
                  aria-label="Logo file"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    if (!['image/png', 'image/jpeg'].includes(file.type)) {
                      setError(
                        'Use a PNG or JPEG logo. A PNG with a transparent background looks best.',
                      );
                      return;
                    }
                    if (file.size > LOGO_MAX_BYTES) {
                      setError('The logo is larger than 100 KB. Use a smaller version of it.');
                      return;
                    }
                    set({ logo: await readAsDataUrl(file) });
                  }}
                />
              </label>
            )}
            {editable && kit.logo && (
              <Button variant="ghost" size="sm" onClick={() => set({ logo: '' })}>
                Remove logo
              </Button>
            )}
          </div>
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
          <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-brand-600"
              checked={Boolean(kit.frame)}
              disabled={!editable || kit.colors.length === 0}
              onChange={(e) => set({ frame: e.target.checked })}
            />
            <span>
              Add a frame in my first brand colour
              {kit.colors.length === 0 && (
                <span className="block text-xs text-muted">Add a brand colour first.</span>
              )}
            </span>
          </label>
        </section>

        <section className="space-y-3" aria-label="Texts">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">AI texts</h3>
          <Textarea
            label="About your business"
            rows={2}
            maxLength={BRAND_KIT_LIMITS.DESCRIPTION_MAX}
            disabled={!editable}
            placeholder="For example: family bakery in Pune since 1998, fresh bread and cakes every morning"
            value={kit.description}
            onChange={(e) => set({ description: e.target.value })}
          />
          <Input
            label="Tone of voice"
            maxLength={BRAND_KIT_LIMITS.VOICE_MAX}
            disabled={!editable}
            placeholder="For example: warm, friendly and simple, a little playful"
            value={kit.voice}
            onChange={(e) => set({ voice: e.target.value })}
          />
          <Input
            label="Words or topics to avoid"
            maxLength={BRAND_KIT_LIMITS.AVOID_MAX}
            disabled={!editable}
            placeholder="For example: cheap, discount, competitor names"
            value={kit.avoid}
            onChange={(e) => set({ avoid: e.target.value })}
          />
        </section>
        <p className="text-xs text-muted">
          Sent with AI requests to the AI service your workspace uses, only when someone presses an
          AI button.
        </p>
      </CardBody>
      {editable && (
        <CardFooter>
          <Button
            variant={dirty ? 'primary' : 'secondary'}
            loading={saving}
            disabled={!dirty}
            onClick={save}
          >
            Save brand kit
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}
