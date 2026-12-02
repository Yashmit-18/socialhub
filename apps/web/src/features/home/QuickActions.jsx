import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router';
import { GRADIENT_TONES } from '../../components/ui/tones.js';
import { cn } from '../../lib/utils.js';

/**
 * Big tappable cards, one per thing the person may do. `actions` is already filtered by
 * permission: `{ key, to, icon, title, text, tone }`; `text` is one short line.
 */
export function QuickActions({ actions }) {
  if (actions.length === 0) return null;
  return (
    <nav aria-label="Quick actions">
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {actions.map(({ key, to, icon: Icon, title, text, tone }) => (
          <li key={key} className="min-w-0">
            <Link
              to={to}
              className="surface surface-hover group flex h-full min-h-28 flex-col gap-3 p-4"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md shadow-slate-900/10 ring-1 ring-white/20 ring-inset',
                  GRADIENT_TONES[tone] ?? GRADIENT_TONES.brand,
                )}
              >
                <Icon className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1 text-[15px] font-semibold text-slate-900 dark:text-white">
                  <span className="min-w-0 break-words">{title}</span>
                  <ArrowRight
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-slate-300 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-slate-500 dark:text-slate-600"
                  />
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-slate-600 dark:text-slate-400">
                  {text}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
