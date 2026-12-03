import { useSearchParams } from 'react-router';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `?date=YYYY-MM-DD` on the composer: a post planned from the calendar, scheduled on that day
 * by default. `{ plannedDate, forget }`; `forget()` drops it from the address.
 */
export function usePlannedDate() {
  const [searchParams, setSearchParams] = useSearchParams();
  const value = searchParams.get('date');
  const plannedDate = DAY.test(value ?? '') ? value : null;
  const forget = () =>
    setSearchParams(
      (params) => {
        const next = new URLSearchParams(params);
        next.delete('date');
        return next;
      },
      { replace: true },
    );
  return { plannedDate, forget };
}
