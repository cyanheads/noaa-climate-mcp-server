/**
 * @fileoverview Deterministic city/state matching against the bundled 428-station
 * ThreadEx v21.2 catalog.
 * @module services/acis/matcher
 */

import { foldLabel } from '@/services/fold-label.js';
import { THREADEX_STATIONS } from './threadex-catalog.js';
import type { ThreadExMatchResult, ThreadExStation } from './types.js';

/** Whole-token prefix abbreviations expanded symmetrically on queries and catalog names. */
const TOKEN_ABBREVIATIONS = new Map<string, string>([
  ['st', 'saint'],
  ['ste', 'sainte'],
  ['ft', 'fort'],
  ['mt', 'mount'],
]);

/**
 * Normalize a city or ThreadEx station label into comparable whole tokens.
 *
 * Reuses `foldLabel` for accent/case/dash/quote folding, drops quotes, splits
 * punctuation (`-`, `.`, `/`, `,`), strips a trailing `area`, and expands
 * whole-token `st`/`ste`/`ft`/`mt` abbreviations. Returns an empty array when
 * no searchable tokens remain (e.g. `"Area"` or punctuation-only input).
 */
export function tokenizeCityLabel(label: string): string[] {
  const normalized = foldLabel(label)
    .replace(/['"]/g, '')
    .replace(/[-./,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?:^|\s)area$/, '')
    .trim();

  if (!normalized) return [];

  return normalized
    .split(' ')
    .filter(Boolean)
    .map((token) => TOKEN_ABBREVIATIONS.get(token) ?? token);
}

interface IndexedStation {
  readonly station: ThreadExStation;
  readonly tokenSets: readonly ReadonlySet<string>[];
}

const STATIONS_BY_STATE = new Map<string, IndexedStation[]>();

for (const station of THREADEX_STATIONS) {
  const tokenSets: ReadonlySet<string>[] = [new Set(tokenizeCityLabel(station.name))];
  for (const alternate of station.alternateNames ?? []) {
    tokenSets.push(new Set(tokenizeCityLabel(alternate)));
  }
  const bucket = STATIONS_BY_STATE.get(station.state);
  const entry: IndexedStation = { station, tokenSets };
  if (bucket) {
    bucket.push(entry);
  } else {
    STATIONS_BY_STATE.set(station.state, [entry]);
  }
}

/** Return all bundled ThreadEx stations for a 2-letter postal state code. */
export function getStateThreadExStations(state: string): readonly ThreadExStation[] {
  const normalizedState = state.trim().toUpperCase();
  return (STATIONS_BY_STATE.get(normalizedState) ?? []).map((entry) => entry.station);
}

/**
 * Generic geographic/prefix/qualifier tokens that must not subset-match a
 * longer station name on their own (e.g. `"St."` for `"St. Louis"` or
 * `"Downtown"` for `"Los Angeles Downtown"`). Exact full-name matches such as
 * `"Key West"` or `"Great Falls"` are checked before this guard applies.
 */
const GENERIC_PLACE_TOKENS = new Set([
  'saint',
  'sainte',
  'fort',
  'mount',
  'san',
  'santa',
  'el',
  'la',
  'las',
  'los',
  'del',
  'des',
  'city',
  'county',
  'airport',
  'downtown',
  'park',
  'marina',
  'bridge',
  'center',
  'central',
  'international',
  'regional',
  'national',
  'municipal',
  'beach',
  'island',
  'lake',
  'bay',
  'port',
  'cape',
  'key',
  'falls',
  'springs',
  'river',
  'valley',
  'junction',
  'rapids',
  'bluff',
  'shoals',
  'head',
  'ridge',
  'point',
  'station',
  'area',
  'north',
  'south',
  'east',
  'west',
  'new',
  'old',
  'grand',
  'great',
  'little',
  'big',
]);

/**
 * Strip a redundant trailing state suffix matching the caller's `state`
 * (e.g. `"Denver, CO"` with `CO`, or `"Washington, D.C."` / `"Washington DC"`
 * with `DC`) while preserving at least one leading token.
 */
function stripTrailingStateTokens(tokens: string[], normalizedState: string): string[] {
  const lowerState = normalizedState.toLowerCase();
  if (
    lowerState === 'dc' &&
    tokens.length > 2 &&
    tokens[tokens.length - 2] === 'd' &&
    tokens[tokens.length - 1] === 'c'
  ) {
    return tokens.slice(0, -2);
  }
  if (tokens.length > 1 && tokens[tokens.length - 1] === lowerState) {
    return tokens.slice(0, -1);
  }
  return tokens;
}

/**
 * Match a `(city, state)` query against the bundled ThreadEx catalog.
 *
 * Strips a redundant trailing state code matching `state`, then matches every
 * normalized query token as a whole token against a station's canonical or
 * alternate display names within the given state. Proper-subset matches require
 * at least one distinctive (non-generic) token so bare qualifiers like `"St."`
 * or `"Downtown"` do not match unrelated stations; exact full-name matches
 * (e.g. `"Key West"`, `"Great Falls"`) always succeed. Never silently picks
 * among multiple matches.
 */
export function matchThreadExCity(city: string, state: string): ThreadExMatchResult {
  const normalizedState = state.trim().toUpperCase();
  const indexed = STATIONS_BY_STATE.get(normalizedState) ?? [];
  const stateStations = indexed.map((entry) => entry.station);
  const queryTokens = stripTrailingStateTokens(tokenizeCityLabel(city), normalizedState);

  if (queryTokens.length === 0) {
    return { kind: 'not_found', stateStations };
  }

  const queryTokenSet = new Set(queryTokens);
  const hasDistinctiveToken = queryTokens.some((token) => !GENERIC_PLACE_TOKENS.has(token));

  const matches: ThreadExStation[] = [];
  for (const entry of indexed) {
    const matched = entry.tokenSets.some((tokenSet) => {
      if (!queryTokens.every((token) => tokenSet.has(token))) return false;
      const isExact = queryTokenSet.size === tokenSet.size;
      return isExact || hasDistinctiveToken;
    });
    if (matched) {
      matches.push(entry.station);
    }
  }

  if (matches.length === 1 && matches[0]) {
    return { kind: 'matched', station: matches[0] };
  }
  if (matches.length > 1) {
    return { kind: 'ambiguous', candidates: matches };
  }
  return { kind: 'not_found', stateStations };
}
