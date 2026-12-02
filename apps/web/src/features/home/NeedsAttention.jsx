import { AlertTriangle, ArrowRight, RotateCw } from 'lucide-react';
import { Button, ButtonLink } from '../../components/ui/Button.jsx';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { softTone } from '../../components/ui/tones.js';
import { cn } from '../../lib/utils.js';

const ICON_TONES = { danger: 'danger', warning: 'warning', info: 'pink' };

/**
 * What needs the person now: `items` are `{ key, icon, tone, text, to?, linkLabel?, note?,
 * onRetry? }`, already filtered to the ones that apply. Renders nothing when there are none.
 */
export function NeedsAttention({ items }) {
  if (items.length === 0) return null;
  return (
    <Card aria-labelledby="home-attention">
      <CardHeader
        icon={AlertTriangle}
        iconTone="warning"
        titleId="home-attention"
        title="Needs attention"
      />
      <ul className="mt-4 divide-y divide-slate-100 border-t border-slate-100 dark:divide-white/5 dark:border-white/5">
        {items.map(({ key, icon: Icon, tone, text, to, linkLabel, note, onRetry }) => (
          <li
            key={key}
            data-testid={`attention-${key}`}
            className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:px-6"
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <span
                aria-hidden="true"
                className={cn(
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                  softTone(ICON_TONES[tone]),
                )}
              >
                <Icon className="h-[18px] w-[18px]" />
              </span>
              <div className="min-w-0 pt-1.5">
                <p className="text-sm font-medium text-slate-900 dark:text-white">{text}</p>
                {note && (
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{note}</p>
                )}
              </div>
            </div>
            {to && (
              <ButtonLink
                to={to}
                variant="secondary"
                size="sm"
                className="self-start sm:self-center"
              >
                {linkLabel} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </ButtonLink>
            )}
            {onRetry && (
              <Button
                variant="secondary"
                size="sm"
                className="self-start sm:self-center"
                onClick={onRetry}
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" /> Try again
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
