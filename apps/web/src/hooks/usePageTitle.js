import { useEffect } from 'react';

const BRAND = 'SocialHub';

/** Names the browser tab after the page ("Posts · SocialHub"), so several open tabs stay apart. */
export function usePageTitle(title) {
  useEffect(() => {
    if (typeof title !== 'string' || !title.trim()) return undefined;
    const previous = document.title;
    document.title = `${title.trim()} · ${BRAND}`;
    return () => {
      document.title = previous;
    };
  }, [title]);
}
