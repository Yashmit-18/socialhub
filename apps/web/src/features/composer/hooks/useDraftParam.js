import { useSearchParams } from 'react-router';

const OBJECT_ID = /^[a-f0-9]{24}$/i;

/**
 * `?draft=<id>` on the composer: a team draft to open, e.g. the copy "Post again" made.
 * `{ draftId, forget }`; `forget()` drops it from the address.
 */
export function useDraftParam() {
  const [searchParams, setSearchParams] = useSearchParams();
  const value = searchParams.get('draft');
  const draftId = OBJECT_ID.test(value ?? '') ? value : null;
  const forget = () =>
    setSearchParams(
      (params) => {
        const next = new URLSearchParams(params);
        next.delete('draft');
        return next;
      },
      { replace: true },
    );
  return { draftId, forget };
}
