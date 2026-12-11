/*
 * The app's colour families, written out once as complete class strings (Tailwind finds classes
 * only as whole strings, so never build one from parts).
 *
 * One brand colour carries every decorative accent; other hues only say something: status
 * (success, warning, danger), the platforms (facebook, instagram), information (sky), demo or
 * simulated data (violet), and a few categorical tones for telling metrics apart (teal, amber).
 * `fuchsia`, `pink` and `blue` were section colours once; they now read as the brand colour, so
 * older callers stay consistent without each being changed.
 *
 * - SOFT_TONES: the quiet tinted chip used for icons inside cards, stat tiles and empty states.
 * - GRADIENT_TONES: the solid section tile (page header, numbered steps, area markers). The
 *   brand tile is midnight sapphire with a champagne gold icon and a gold hairline (it sets the
 *   text and ring colour too, so callers' `text-white ring-white/20` give way to it); the
 *   categorical tiles stay one hue that deepens slightly.
 */
const SOFT_BRAND = 'bg-brand-50 text-brand-600 dark:bg-brand-400/10 dark:text-brand-300';

export const SOFT_TONES = {
  neutral: 'bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300',
  brand: SOFT_BRAND,
  violet: 'bg-violet-50 text-violet-600 dark:bg-violet-400/10 dark:text-violet-300',
  fuchsia: SOFT_BRAND,
  pink: SOFT_BRAND,
  blue: SOFT_BRAND,
  sky: 'bg-sky-50 text-sky-700 dark:bg-sky-400/10 dark:text-sky-300',
  teal: 'bg-teal-50 text-teal-700 dark:bg-teal-400/10 dark:text-teal-300',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300',
  success: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300',
  warning: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300',
  danger: 'bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-300',
  facebook: 'bg-[#1877F2]/10 text-[#1877F2] dark:bg-[#1877F2]/15 dark:text-[#6ea8fb]',
  instagram: 'bg-pink-50 text-pink-600 dark:bg-pink-400/10 dark:text-pink-300',
};

const GRADIENT_BRAND =
  'from-brand-700 to-brand-950 text-gold-300 ring-gold-300/30 dark:from-brand-600 dark:to-brand-900';

export const GRADIENT_TONES = {
  brand: GRADIENT_BRAND,
  violet: GRADIENT_BRAND,
  pink: GRADIENT_BRAND,
  blue: GRADIENT_BRAND,
  sky: GRADIENT_BRAND,
  fuchsia: GRADIENT_BRAND,
  rose: GRADIENT_BRAND,
  teal: 'from-teal-500 to-teal-700',
  amber: 'from-amber-400 to-amber-600',
  neutral: 'from-slate-600 to-slate-800',
};

/** The soft chip for a tone key; unknown keys fall back to the brand chip. */
export function softTone(key) {
  return SOFT_TONES[key] ?? SOFT_TONES.brand;
}
