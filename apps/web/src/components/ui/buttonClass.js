import { cn } from '../../lib/utils.js';

/*
 * The main action is a solid brand blue with a hairline inner highlight; secondary buttons keep
 * a hairline border. Every variant presses in slightly; disabled buttons stay still.
 */
const VARIANTS = {
  primary: cn(
    'bg-brand-600 text-white',
    'shadow-[0_1px_2px_rgb(16_24_40/0.14),inset_0_1px_0_0_rgb(255_255_255/0.12)]',
    'hover:bg-brand-700 active:bg-brand-800',
    'disabled:bg-brand-600/60 disabled:shadow-none dark:disabled:bg-brand-500/40',
    // Working is not unavailable: a busy button keeps its full colour.
    'aria-busy:bg-brand-600 dark:aria-busy:bg-brand-600',
  ),
  // The main action of a repeated row or card, or a global shortcut next to a page's own
  // primary button: brand-coloured without being a second solid button.
  tonal: cn(
    'border border-brand-200 bg-brand-50 text-brand-700',
    'hover:border-brand-300 hover:bg-brand-100',
    'dark:border-brand-400/25 dark:bg-brand-500/10 dark:text-brand-200 dark:hover:border-brand-400/40 dark:hover:bg-brand-500/20',
  ),
  secondary: cn(
    'border border-slate-200 bg-white text-slate-800 shadow-[0_1px_2px_rgb(16_24_40/0.05)]',
    'hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900',
    'dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 dark:shadow-none',
    'dark:hover:border-white/20 dark:hover:bg-white/[0.07]',
  ),
  ghost:
    'text-slate-600 hover:bg-slate-900/[0.05] hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-white',
  danger: cn(
    'bg-rose-600 text-white shadow-[0_1px_2px_rgb(16_24_40/0.12),inset_0_1px_0_0_rgb(255_255_255/0.12)]',
    'hover:bg-rose-700 active:bg-rose-800',
    'disabled:bg-rose-600/60',
  ),
  'danger-outline':
    'border border-rose-200 text-rose-600 hover:border-rose-300 hover:bg-rose-50 dark:border-rose-500/30 dark:text-rose-400 dark:hover:bg-rose-500/10',
};

const SIZES = {
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-lg',
  md: 'h-9 px-3.5 text-sm gap-2 rounded-lg',
  lg: 'h-10 px-4 text-sm gap-2 rounded-lg',
  icon: 'h-9 w-9 rounded-lg',
};

/** The classes of a button, for elements that must stay links (e.g. to another site). */
export function buttonClass({ variant = 'primary', size = 'md', className } = {}) {
  return cn(
    'inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap select-none',
    'transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-150 active:scale-[0.98]',
    'disabled:cursor-not-allowed disabled:opacity-70 disabled:active:scale-100',
    'aria-busy:cursor-progress aria-busy:opacity-100',
    VARIANTS[variant],
    SIZES[size],
    className,
  );
}
