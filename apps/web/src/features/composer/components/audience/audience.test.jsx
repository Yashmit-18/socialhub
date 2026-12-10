// Audience location in "More options". MOCKED FRONTEND TESTS: the SocialHub API is a fetch
// mock; the API's own rules (and what Facebook is sent) are tested in apps/api/test/audience.test.js.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useReducer } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../../../../lib/api.js';
import { apiError, jsonResponse, mockFetch } from '../../../../test/fetchMock.js';
import { composerReducer, createInitialComposerState } from '../../model/composerState.js';
import { fromContentPackage, toContentPackageInput } from '../../model/serialize.js';
import { AudienceLocation } from './AudienceLocation.jsx';
import { audienceSummary, findCountries } from './countries.js';

const SEARCH = 'GET /workspaces/w1/meta/locations';
const pune = { key: '1035921', name: 'Pune', detail: 'Maharashtra, India', countryCode: 'IN' };

let latest;
function Harness({ platforms }) {
  const [state, dispatch] = useReducer(composerReducer, undefined, createInitialComposerState);
  useEffect(() => {
    latest = state;
  });
  return (
    <AudienceLocation state={state} dispatch={dispatch} workspaceId="w1" platforms={platforms} />
  );
}

function renderAudience(platforms = ['FACEBOOK_PAGE']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Harness platforms={platforms} />
    </QueryClientProvider>,
  );
}

beforeEach(() => setAccessToken('test-token'));
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

describe('audience location', () => {
  it('adds a city from the search, then a country, and removes them', async () => {
    const user = userEvent.setup();
    const api = mockFetch({
      [SEARCH]: ({ url }) => {
        expect(url.searchParams.get('type')).toBe('city');
        return jsonResponse(200, { items: [pune] });
      },
    });
    renderAudience();
    await user.type(screen.getByRole('searchbox'), 'Pun');
    const results = await screen.findByRole('list', { name: 'Places found' });
    await user.click(within(results).getByRole('button', { name: /Pune/ }));
    expect(api.count(SEARCH)).toBeGreaterThan(0);
    expect(latest.audience.cities).toEqual([
      { key: '1035921', name: 'Pune', detail: 'Maharashtra, India' },
    ]);

    await user.click(screen.getByRole('radio', { name: /Country/ }));
    await user.type(screen.getByRole('searchbox'), 'Ind');
    await user.click(screen.getByRole('button', { name: /^India/ }));
    expect(latest.audience.countries).toEqual(['IN']);
    const chosen = screen.getByRole('list', { name: 'Chosen places' });
    expect(within(chosen).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('2 places chosen')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove Pune' }));
    expect(latest.audience.cities).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Remove all' }));
    expect(latest.audience.countries).toEqual([]);
  });

  it('switches to "only people here" with a clear warning', async () => {
    const user = userEvent.setup();
    mockFetch({});
    renderAudience();
    expect(screen.getByText(/Others can still see it/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Only people here' }));
    expect(latest.audience.mode).toBe('ONLY');
    expect(screen.getByText(/Everyone else/)).toBeInTheDocument();
  });

  it('shows why places cannot be searched', async () => {
    const user = userEvent.setup();
    const api = mockFetch({
      [SEARCH]: () =>
        apiError(
          503,
          'LOCATION_SEARCH_UNAVAILABLE',
          'Facebook does not let SocialHub search cities and states yet. You can still choose countries.',
        ),
    });
    renderAudience();
    await user.click(screen.getByRole('radio', { name: /State/ }));
    await user.type(screen.getByRole('searchbox'), 'Maha');
    expect(await screen.findByText(/does not let SocialHub search cities/)).toBeInTheDocument();
    // Cities and states are switched off; countries still work, and Facebook is not asked again.
    expect(screen.getByRole('radio', { name: /City/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /State/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /Country/ })).toHaveAttribute('aria-checked', 'true');
    const asked = api.count(SEARCH);
    await user.type(screen.getByRole('searchbox'), 'Ind');
    expect(screen.getByRole('button', { name: /^India/ })).toBeInTheDocument();
    expect(api.count(SEARCH)).toBe(asked);
  });

  it('says Instagram does not use it', async () => {
    const user = userEvent.setup();
    mockFetch({});
    renderAudience(['INSTAGRAM_ACCOUNT']);
    await user.click(screen.getByRole('radio', { name: /Country/ }));
    await user.type(screen.getByRole('searchbox'), 'Nepal');
    await user.keyboard('{Enter}');
    expect(latest.audience.countries).toEqual(['NP']);
    expect(screen.getByText(/Choose a Facebook Page/)).toBeInTheDocument();
    expect(screen.getByText(/Instagram has no audience location/)).toBeInTheDocument();
  });
});

describe('audience helpers', () => {
  it('finds countries by name or code and summarises places', () => {
    expect(findCountries('india')[0].code).toBe('IN');
    expect(findCountries('us')[0].code).toBe('US');
    expect(findCountries('')).toEqual([]);
    expect(
      audienceSummary({
        countries: ['IN'],
        regions: [{ key: '1', name: 'Goa' }],
        cities: [{ key: '2', name: 'Pune' }],
      }),
    ).toBe('Pune, Goa +1');
    expect(audienceSummary(null)).toBe('');
  });

  it('is sent to the API only when it names a place, and read back safely', () => {
    const state = createInitialComposerState();
    expect(toContentPackageInput(state).input.audience).toBeNull();
    const loaded = fromContentPackage({
      audience: {
        mode: 'ONLY',
        countries: ['IN', 'india', 'IN'],
        cities: [
          { key: '1035921', name: 'Pune' },
          { key: 'x', name: 'Bad' },
        ],
      },
    });
    expect(loaded.audience).toEqual({
      mode: 'ONLY',
      countries: ['IN'],
      regions: [],
      cities: [{ key: '1035921', name: 'Pune', detail: '' }],
    });
    expect(toContentPackageInput(loaded).input.audience).toEqual(loaded.audience);
  });
});
