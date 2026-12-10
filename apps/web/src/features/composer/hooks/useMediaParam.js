import { useSearchParams } from 'react-router';

const OBJECT_ID = /^[a-f0-9]{24}$/i;

/**
 * `?media=<id>,<id>` ("Use in a new post" on the Media library page): the library files to put
 * in the post. `forget` removes the parameter, so a reload does not add them again.
 */
export function useMediaParam(max = 20) {
  const [searchParams, setSearchParams] = useSearchParams();
  const mediaIds = [
    ...new Set(
      (searchParams.get('media') ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter((id) => OBJECT_ID.test(id)),
    ),
  ].slice(0, max);
  const forget = () =>
    setSearchParams(
      (params) => {
        const next = new URLSearchParams(params);
        next.delete('media');
        return next;
      },
      { replace: true },
    );
  return { mediaIds, forget };
}
