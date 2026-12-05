import { Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { Input, Select } from '../../components/ui/Field.jsx';
import { PUBLISHING_LIMITS, SOCIAL_PLATFORMS } from '@socialhub/shared';

/** Typing waits this long before the list is asked again. */
export const SEARCH_DELAY_MS = 300;

const platformName = (platform) =>
  platform === SOCIAL_PLATFORMS.INSTAGRAM_ACCOUNT ? 'Instagram' : 'Facebook';

/**
 * Find posts: words in the caption or hashtags, and one Page or Instagram account.
 * `value: { q, accountId }`; `onChange` gets the whole new value (the text after a short pause).
 */
export function PostFilters({ value, onChange, accounts = [] }) {
  const [text, setText] = useState(value.q ?? '');
  const [shownQ, setShownQ] = useState(value.q);

  // A filter changed from outside (for example "Clear search") shows in the box too.
  if (value.q !== shownQ) {
    setShownQ(value.q);
    setText(value.q ?? '');
  }

  useEffect(() => {
    if (text.trim() === (value.q ?? '').trim()) return undefined;
    const timer = setTimeout(() => onChange({ ...value, q: text }), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text, value, onChange]);

  const filtered = Boolean(value.q?.trim() || value.accountId);
  return (
    <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-end" role="search">
      <div className="relative min-w-0 flex-1">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden="true"
        />
        <Input
          type="search"
          aria-label="Search posts"
          placeholder="Search captions and hashtags"
          inputClassName="pl-9"
          value={text}
          maxLength={PUBLISHING_LIMITS.JOBS_SEARCH_MAX}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onChange({ ...value, q: text });
          }}
        />
      </div>
      {accounts.length > 1 && (
        <Select
          aria-label="Show posts for"
          className="sm:w-64"
          value={value.accountId ?? ''}
          onChange={(e) => onChange({ ...value, accountId: e.target.value || undefined })}
        >
          <option value="">All accounts</option>
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name} ({platformName(account.platform)})
            </option>
          ))}
        </Select>
      )}
      {filtered && (
        <Button
          variant="ghost"
          onClick={() => {
            setText('');
            onChange({});
          }}
        >
          <X className="h-4 w-4" aria-hidden="true" />
          Clear
        </Button>
      )}
    </div>
  );
}
