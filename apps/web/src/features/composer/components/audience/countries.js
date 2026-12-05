/**
 * Countries a post's audience can name: ISO 3166-1 alpha-2 codes, the form Meta's
 * `geo_locations.countries` takes. Names come from the browser (Intl.DisplayNames) in the
 * person's language, with the code as a fallback.
 */
const CODES = (
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR ' +
  'BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ' +
  'ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR ' +
  'HT HU ID IE IL IM IN IQ IS IT JE JM JO JP KE KG KH KI KM KN KR KW KY KZ LA LB LC LI LK LR ' +
  'LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC ' +
  'NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RW ' +
  'SA SB SC SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SZ TC TD TG TH TJ TK TL TM TN TO TR ' +
  'TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'
).split(' ');

let names = null;
function displayNames() {
  if (names !== null) return names;
  try {
    names = new Intl.DisplayNames(undefined, { type: 'region' });
  } catch {
    names = false;
  }
  return names;
}

export function countryName(code) {
  try {
    return displayNames()?.of(code) || code;
  } catch {
    return code;
  }
}

let sorted = null;
/** Every country as { code, name }, by name. */
export function allCountries() {
  if (!sorted) {
    sorted = CODES.map((code) => ({ code, name: countryName(code) })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }
  return sorted;
}

/** Countries whose name or code matches `query` (case and accents ignored). */
export function findCountries(query, limit = 8) {
  const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const q = fold(query.trim());
  if (!q) return [];
  const list = allCountries();
  const starts = list.filter((c) => fold(c.name).startsWith(q) || c.code.toLowerCase() === q);
  const contains = list.filter((c) => !starts.includes(c) && fold(c.name).includes(q));
  return [...starts, ...contains].slice(0, limit);
}

/** A short sentence of where the post is meant for, for summaries ("Pune, Maharashtra +2"). */
export function audienceSummary(audience) {
  const names = [
    ...(audience?.cities ?? []).map((p) => p.name),
    ...(audience?.regions ?? []).map((p) => p.name),
    ...(audience?.countries ?? []).map(countryName),
  ];
  if (!names.length) return '';
  const shown = names.slice(0, 2).join(', ');
  return names.length > 2 ? `${shown} +${names.length - 2}` : shown;
}
