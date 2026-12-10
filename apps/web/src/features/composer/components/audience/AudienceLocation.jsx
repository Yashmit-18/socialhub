import {
  AUDIENCE_LIMITS,
  AUDIENCE_MODES,
  AUDIENCE_PLACE_TYPES,
  AUDIENCE_SEARCH_ERRORS,
  SOCIAL_PLATFORMS,
  audiencePlaceCount,
} from '@socialhub/shared';
import { Building2, Globe2, Info, Loader2, MapPin, Plus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { SegmentedControl } from '../../../../components/ui/SegmentedControl.jsx';
import { cn } from '../../../../lib/utils.js';
import { composerActions, emptyAudience } from '../../model/composerState.js';
import { useDebounced, useLocationSearch } from './api.js';
import { countryName, findCountries } from './countries.js';

const KINDS = Object.freeze({ COUNTRY: 'country', ...AUDIENCE_PLACE_TYPES });

/** Workspaces where Facebook refused the place search during this visit (id → reason). */
const searchBlocked = new Map();

const KIND_OPTIONS = [
  { value: KINDS.COUNTRY, label: 'Country', icon: Globe2 },
  { value: KINDS.REGION, label: 'State / region', icon: MapPin },
  { value: KINDS.CITY, label: 'City', icon: Building2 },
];

const MODE_OPTIONS = [
  [AUDIENCE_MODES.PREFER, 'Show more to people here'],
  [AUDIENCE_MODES.ONLY, 'Only people here'],
];

const MODE_NOTES = {
  [AUDIENCE_MODES.PREFER]:
    'Facebook shows the post more to people in these places. Others can still see it, and reach is never guaranteed.',
  [AUDIENCE_MODES.ONLY]:
    'Only people in these places can see the post on Facebook. Everyone else, including people visiting the Page from elsewhere, will not see it.',
};

const PLACEHOLDERS = {
  [KINDS.COUNTRY]: 'Search countries, like India',
  [KINDS.REGION]: 'Search states or regions, like Maharashtra',
  [KINDS.CITY]: 'Search cities, like Pune',
};

function Chip({ icon: Icon, label, detail, onRemove }) {
  return (
    <li className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-slate-200 bg-white py-1 pr-1 pl-2.5 text-sm dark:border-white/10 dark:bg-white/[0.04]">
      <Icon className="h-3.5 w-3.5 shrink-0 text-brand-500" aria-hidden="true" />
      <span className="truncate font-medium text-slate-800 dark:text-slate-100">{label}</span>
      {detail && <span className="truncate text-xs text-muted">{detail}</span>}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${label}`}
        className="ml-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </li>
  );
}

/** Search results as a list of buttons; picking one adds it. */
function Results({ id, items, onPick, empty }) {
  if (!items.length) {
    return empty ? <p className="px-1 py-2 text-sm text-muted">{empty}</p> : null;
  }
  return (
    <ul
      id={id}
      aria-label="Places found"
      className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white dark:divide-white/5 dark:border-white/10 dark:bg-white/[0.03]"
    >
      {items.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            disabled={item.chosen}
            onClick={() => onPick(item)}
            className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none disabled:cursor-default disabled:opacity-60 dark:hover:bg-white/[0.05] dark:focus-visible:bg-white/[0.05]"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-slate-800 dark:text-slate-100">
                {item.name}
              </span>
              {item.detail && (
                <span className="block truncate text-xs text-muted">{item.detail}</span>
              )}
            </span>
            {item.chosen ? (
              <span className="text-xs text-muted">Added</span>
            ) : (
              <Plus className="h-4 w-4 shrink-0 text-brand-500" aria-hidden="true" />
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Audience location (Facebook Pages only): the countries, states and cities a post is meant
 * for, and whether Facebook should prefer people there or show it to them only. Countries
 * come from a fixed list; states and cities from Meta's location search, through the API.
 *
 * Props: state, dispatch, workspaceId, platforms (platforms with selected accounts).
 */
export function AudienceLocation({ state, dispatch, workspaceId, platforms = [] }) {
  const baseId = useId();
  const audience = state.audience ?? emptyAudience();
  // Once Facebook said that it does not allow the place search, it is not asked again during
  // this visit: countries still work, cities and states are switched off with the reason.
  const [blocked, setBlocked] = useState(() => searchBlocked.get(workspaceId) ?? null);
  const [kind, setKind] = useState(() => (blocked ? KINDS.COUNTRY : KINDS.CITY));
  const [query, setQuery] = useState('');
  const settled = useDebounced(query);
  const searchType = kind === KINDS.COUNTRY || blocked ? null : kind;
  const search = useLocationSearch(searchType ? workspaceId : null, {
    q: settled,
    type: searchType ?? KINDS.CITY,
  });

  if (search.error?.code === AUDIENCE_SEARCH_ERRORS.SEARCH_UNAVAILABLE && !blocked) {
    searchBlocked.set(workspaceId, search.error.message);
    setBlocked(search.error.message);
    setKind(KINDS.COUNTRY);
    setQuery('');
  }

  const count = audiencePlaceCount(audience);
  const hasFacebook = platforms.includes(SOCIAL_PLATFORMS.FACEBOOK_PAGE);
  const hasInstagram = platforms.includes(SOCIAL_PLATFORMS.INSTAGRAM_ACCOUNT);
  const set = (patch) => dispatch(composerActions.setAudience({ ...audience, ...patch }));

  const full = {
    [KINDS.COUNTRY]: audience.countries.length >= AUDIENCE_LIMITS.COUNTRIES_MAX,
    [KINDS.REGION]: audience.regions.length >= AUDIENCE_LIMITS.REGIONS_MAX,
    [KINDS.CITY]: audience.cities.length >= AUDIENCE_LIMITS.CITIES_MAX,
  }[kind];

  const trimmed = query.trim();
  const tooShort = trimmed.length < AUDIENCE_LIMITS.SEARCH_MIN;
  let results = [];
  if (kind === KINDS.COUNTRY) {
    results = findCountries(trimmed).map((c) => ({
      id: c.code,
      code: c.code,
      name: c.name,
      detail: '',
      chosen: audience.countries.includes(c.code),
    }));
  } else if (!tooShort && settled.trim() === trimmed && search.data) {
    const chosen = new Set(
      (kind === KINDS.CITY ? audience.cities : audience.regions).map((p) => p.key),
    );
    results = (search.data.items ?? []).map((p) => ({
      ...p,
      id: p.key,
      chosen: chosen.has(p.key),
    }));
  }
  const searching =
    kind !== KINDS.COUNTRY && !tooShort && (search.isFetching || settled.trim() !== trimmed);

  const pick = (item) => {
    if (item.chosen || full) return;
    if (kind === KINDS.COUNTRY) set({ countries: [...audience.countries, item.code] });
    else {
      const place = { key: item.key, name: item.name, detail: item.detail ?? '' };
      if (kind === KINDS.CITY) set({ cities: [...audience.cities, place] });
      else set({ regions: [...audience.regions, place] });
    }
    setQuery('');
  };

  const resultsId = `${baseId}-results`;
  const inputId = `${baseId}-query`;
  const empty =
    kind === KINDS.COUNTRY
      ? trimmed
        ? 'No country by that name.'
        : ''
      : !tooShort && !searching && search.isSuccess
        ? 'Facebook found no place by that name.'
        : '';

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Choose where the people you want to reach live. Facebook Pages only.
      </p>

      <SegmentedControl
        label="Who sees the post"
        model="radio"
        size="sm"
        options={MODE_OPTIONS}
        value={audience.mode}
        onChange={(mode) => set({ mode })}
      />
      <p
        className={cn(
          'flex gap-2 rounded-xl px-3.5 py-2.5 text-xs leading-relaxed',
          audience.mode === AUDIENCE_MODES.ONLY
            ? 'bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-100'
            : 'bg-slate-50 text-muted dark:bg-white/[0.03]',
        )}
      >
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{MODE_NOTES[audience.mode]}</span>
      </p>

      {count > 0 && (
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {count} {count === 1 ? 'place' : 'places'} chosen
            </span>
            <button
              type="button"
              onClick={() => dispatch(composerActions.setAudience(emptyAudience()))}
              className="text-xs font-medium text-muted hover:text-rose-600"
            >
              Remove all
            </button>
          </div>
          <ul className="flex flex-wrap gap-2" aria-label="Chosen places">
            {audience.countries.map((code) => (
              <Chip
                key={`c-${code}`}
                icon={Globe2}
                label={countryName(code)}
                onRemove={() => set({ countries: audience.countries.filter((c) => c !== code) })}
              />
            ))}
            {audience.regions.map((p) => (
              <Chip
                key={`r-${p.key}`}
                icon={MapPin}
                label={p.name}
                detail={p.detail}
                onRemove={() => set({ regions: audience.regions.filter((r) => r.key !== p.key) })}
              />
            ))}
            {audience.cities.map((p) => (
              <Chip
                key={`t-${p.key}`}
                icon={Building2}
                label={p.name}
                detail={p.detail}
                onRemove={() => set({ cities: audience.cities.filter((c) => c.key !== p.key) })}
              />
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-2">
        <SegmentedControl
          label="Kind of place to add"
          model="radio"
          size="sm"
          options={KIND_OPTIONS.map((option) =>
            blocked && option.value !== KINDS.COUNTRY ? { ...option, disabled: true } : option,
          )}
          value={kind}
          onChange={(next) => {
            setKind(next);
            setQuery('');
          }}
        />
        {blocked && (
          <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">
            {blocked}
          </p>
        )}
        <label htmlFor={inputId} className="sr-only">
          {PLACEHOLDERS[kind]}
        </label>
        <div className="relative">
          <input
            id={inputId}
            type="search"
            value={query}
            maxLength={AUDIENCE_LIMITS.SEARCH_MAX}
            disabled={full}
            autoComplete="off"
            placeholder={full ? 'The most Facebook allows is chosen' : PLACEHOLDERS[kind]}
            aria-controls={results.length ? resultsId : undefined}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                const first = results.find((r) => !r.chosen);
                if (first) pick(first);
              }
            }}
            className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-400 focus:ring-4 focus:ring-brand-500/10 focus:outline-none disabled:opacity-60 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
          />
          {searching && (
            <Loader2
              className="absolute top-3 right-3 h-4 w-4 animate-spin text-slate-400"
              aria-hidden="true"
            />
          )}
        </div>
        {search.isError && kind !== KINDS.COUNTRY && !tooShort ? (
          <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">
            {search.error?.message ?? 'Places could not be searched.'}
          </p>
        ) : (
          <Results id={resultsId} items={results} onPick={pick} empty={empty} />
        )}
        <p className="sr-only" aria-live="polite">
          {searching ? 'Searching…' : results.length ? `${results.length} places found` : ''}
        </p>
      </div>

      {count > 0 && !hasFacebook && (
        <p className="text-xs text-muted">
          Choose a Facebook Page to post to: the audience location is used only there.
        </p>
      )}
      {count > 0 && hasInstagram && (
        <p className="text-xs text-muted">
          Instagram has no audience location, so it shows the post as usual there.
        </p>
      )}
    </div>
  );
}
