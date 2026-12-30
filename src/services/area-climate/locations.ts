/**
 * @fileoverview Location resolution, FIPS-to-nClimDiv translation, base-period
 * selection, and upfront parameter validation for NCEI Climate at a Glance.
 *
 * NCEI's nClimDiv state IDs (1–48 alphabetical for CONUS, 50 AK, 51 HI) collide
 * numerically with 46 of 51 Census state FIPS codes (for example, `45` is
 * Washington in nClimDiv but South Carolina in FIPS). CDO `CLIM_DIV` IDs carry
 * the Census FIPS state prefix (`CLIM:5303` = WA div 3), while NCEI Climate at
 * a Glance `/divisional/` expects the zero-padded two-digit nClimDiv prefix
 * (`4503`). Translating every state and division through one verified table
 * keeps the two vocabularies from colliding silently.
 *
 * @module services/area-climate/locations
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';
import {
  AREA_CLIMATE_PARAMETERS,
  type AreaClimateParameter,
  type AreaClimateQuery,
  type ResolvedAreaClimateTarget,
} from './types.js';

/** Metadata for one U.S. state or the District of Columbia. */
export interface StateFipsEntry {
  readonly fips: string;
  readonly name: string;
  /**
   * NCEI nClimDiv state ID (`1`–`48` CONUS, `50` AK, `51` HI).
   *
   * Omitted for the District of Columbia (`11`): although NCEI's UI constants
   * list `49` for DC, `/statewide/time-series/49/...` returns HTTP 404. NCEI
   * publishes DC exclusively under `/county/time-series/MD-511/...`.
   */
  readonly nClimDiv?: number;
  readonly postal: string;
}

/**
 * Complete 50-state plus DC table cross-checked against NCEI's
 * `window.cag.constants.usStates`.
 */
export const US_STATE_FIPS_TABLE: readonly StateFipsEntry[] = [
  { fips: '01', postal: 'AL', name: 'Alabama', nClimDiv: 1 },
  { fips: '02', postal: 'AK', name: 'Alaska', nClimDiv: 50 },
  { fips: '04', postal: 'AZ', name: 'Arizona', nClimDiv: 2 },
  { fips: '05', postal: 'AR', name: 'Arkansas', nClimDiv: 3 },
  { fips: '06', postal: 'CA', name: 'California', nClimDiv: 4 },
  { fips: '08', postal: 'CO', name: 'Colorado', nClimDiv: 5 },
  { fips: '09', postal: 'CT', name: 'Connecticut', nClimDiv: 6 },
  { fips: '10', postal: 'DE', name: 'Delaware', nClimDiv: 7 },
  { fips: '11', postal: 'DC', name: 'District of Columbia' },
  { fips: '12', postal: 'FL', name: 'Florida', nClimDiv: 8 },
  { fips: '13', postal: 'GA', name: 'Georgia', nClimDiv: 9 },
  { fips: '15', postal: 'HI', name: 'Hawaii', nClimDiv: 51 },
  { fips: '16', postal: 'ID', name: 'Idaho', nClimDiv: 10 },
  { fips: '17', postal: 'IL', name: 'Illinois', nClimDiv: 11 },
  { fips: '18', postal: 'IN', name: 'Indiana', nClimDiv: 12 },
  { fips: '19', postal: 'IA', name: 'Iowa', nClimDiv: 13 },
  { fips: '20', postal: 'KS', name: 'Kansas', nClimDiv: 14 },
  { fips: '21', postal: 'KY', name: 'Kentucky', nClimDiv: 15 },
  { fips: '22', postal: 'LA', name: 'Louisiana', nClimDiv: 16 },
  { fips: '23', postal: 'ME', name: 'Maine', nClimDiv: 17 },
  { fips: '24', postal: 'MD', name: 'Maryland', nClimDiv: 18 },
  { fips: '25', postal: 'MA', name: 'Massachusetts', nClimDiv: 19 },
  { fips: '26', postal: 'MI', name: 'Michigan', nClimDiv: 20 },
  { fips: '27', postal: 'MN', name: 'Minnesota', nClimDiv: 21 },
  { fips: '28', postal: 'MS', name: 'Mississippi', nClimDiv: 22 },
  { fips: '29', postal: 'MO', name: 'Missouri', nClimDiv: 23 },
  { fips: '30', postal: 'MT', name: 'Montana', nClimDiv: 24 },
  { fips: '31', postal: 'NE', name: 'Nebraska', nClimDiv: 25 },
  { fips: '32', postal: 'NV', name: 'Nevada', nClimDiv: 26 },
  { fips: '33', postal: 'NH', name: 'New Hampshire', nClimDiv: 27 },
  { fips: '34', postal: 'NJ', name: 'New Jersey', nClimDiv: 28 },
  { fips: '35', postal: 'NM', name: 'New Mexico', nClimDiv: 29 },
  { fips: '36', postal: 'NY', name: 'New York', nClimDiv: 30 },
  { fips: '37', postal: 'NC', name: 'North Carolina', nClimDiv: 31 },
  { fips: '38', postal: 'ND', name: 'North Dakota', nClimDiv: 32 },
  { fips: '39', postal: 'OH', name: 'Ohio', nClimDiv: 33 },
  { fips: '40', postal: 'OK', name: 'Oklahoma', nClimDiv: 34 },
  { fips: '41', postal: 'OR', name: 'Oregon', nClimDiv: 35 },
  { fips: '42', postal: 'PA', name: 'Pennsylvania', nClimDiv: 36 },
  { fips: '44', postal: 'RI', name: 'Rhode Island', nClimDiv: 37 },
  { fips: '45', postal: 'SC', name: 'South Carolina', nClimDiv: 38 },
  { fips: '46', postal: 'SD', name: 'South Dakota', nClimDiv: 39 },
  { fips: '47', postal: 'TN', name: 'Tennessee', nClimDiv: 40 },
  { fips: '48', postal: 'TX', name: 'Texas', nClimDiv: 41 },
  { fips: '49', postal: 'UT', name: 'Utah', nClimDiv: 42 },
  { fips: '50', postal: 'VT', name: 'Vermont', nClimDiv: 43 },
  { fips: '51', postal: 'VA', name: 'Virginia', nClimDiv: 44 },
  { fips: '53', postal: 'WA', name: 'Washington', nClimDiv: 45 },
  { fips: '54', postal: 'WV', name: 'West Virginia', nClimDiv: 46 },
  { fips: '55', postal: 'WI', name: 'Wisconsin', nClimDiv: 47 },
  { fips: '56', postal: 'WY', name: 'Wyoming', nClimDiv: 48 },
];

/** Indexed lookup by two-digit Census state FIPS code. */
export const STATE_BY_FIPS: ReadonlyMap<string, StateFipsEntry> = new Map(
  US_STATE_FIPS_TABLE.map((entry) => [entry.fips, entry]),
);

/** U.S. territories (Census FIPS 60–78) not served by NCEI Climate at a Glance. */
const TERRITORY_BY_FIPS: ReadonlyMap<string, string> = new Map([
  ['60', 'American Samoa'],
  ['64', 'Federated States of Micronesia'],
  ['66', 'Guam'],
  ['68', 'Marshall Islands'],
  ['69', 'Northern Mariana Islands'],
  ['70', 'Palau'],
  ['72', 'Puerto Rico'],
  ['74', 'U.S. Minor Outlying Islands'],
  ['78', 'U.S. Virgin Islands'],
]);

const VALID_PARAMETERS = new Set<string>(AREA_CLIMATE_PARAMETERS);
const GLOBAL_PARAMETERS = new Set<AreaClimateParameter>(['tavg', 'pcp']);
const AK_HI_EXCLUDED_PARAMETERS = new Set<AreaClimateParameter>(['hdd', 'cdd', 'pdsi']);

const BASE_PERIOD_CONUS = '?base_prd=true&begbaseyear=1901&endbaseyear=2000';
const BASE_PERIOD_ALASKA = '?base_prd=true&begbaseyear=1925&endbaseyear=2000';
const BASE_PERIOD_HAWAII_AND_GLOBAL_PCP = '?base_prd=true&begbaseyear=1991&endbaseyear=2020';

const GLOBE_PATTERN = /^globe$/i;
const NATIONAL_PATTERN = /^fips:us$/i;
const REGIONAL_PATTERN = /^clim:(\d{3})$/i;
const DIVISIONAL_PATTERN = /^clim:(\d{2})(\d{2})$/i;
const STATEWIDE_PATTERN = /^fips:(\d{2})$/i;
const COUNTY_PATTERN = /^fips:(\d{2})(\d{3})$/i;

/** Base-period query string verified against NCEI's `basePeriods` constants for each state. */
function stateBasePeriodQuery(stateFips: string): string {
  if (stateFips === '02') return BASE_PERIOD_ALASKA;
  if (stateFips === '15') return BASE_PERIOD_HAWAII_AND_GLOBAL_PCP;
  return BASE_PERIOD_CONUS;
}

/** Reject territory FIPS codes or unknown two-digit state FIPS codes before any HTTP call. */
function requireStateFips(stateFips: string, locationId: string): StateFipsEntry {
  const territory = TERRITORY_BY_FIPS.get(stateFips);
  if (territory) {
    throw validationError(
      `${territory} (${locationId}) is a U.S. territory not covered by NCEI Climate at a Glance; only the 50 U.S. states, DC, Contiguous U.S. (FIPS:US), NOAA climate regions (CLIM:101–109), and global land-and-ocean (globe) are available.`,
      { reason: 'validation_error', locationId, stateFips },
    );
  }
  const state = STATE_BY_FIPS.get(stateFips);
  if (!state) {
    throw validationError(
      `Unknown U.S. state FIPS code "${stateFips}" in "${locationId}". Use a valid 50-state or DC FIPS code (01–56).`,
      { reason: 'validation_error', locationId, stateFips },
    );
  }
  return state;
}

/** Reject degree days and Palmer drought indices for Alaska and Hawaii across all sub-national scopes. */
function assertStateSupportsParameter(
  state: StateFipsEntry,
  parameter: AreaClimateParameter,
): void {
  if ((state.fips === '02' || state.fips === '15') && AK_HI_EXCLUDED_PARAMETERS.has(parameter)) {
    throw validationError(
      `Parameter "${parameter}" is not published for ${state.name} in NCEI Climate at a Glance (hdd, cdd, and pdsi are excluded for Alaska and Hawaii).`,
      { reason: 'validation_error', stateFips: state.fips, parameter },
    );
  }
}

/**
 * Validate query bounds and translate a caller `locationId` into its verified
 * NCEI Climate at a Glance route and base-period query string.
 *
 * Throws `ValidationError` (`data.reason: 'validation_error'`) for every
 * unsupported scope/parameter combination so invalid requests make zero
 * upstream HTTP calls.
 */
export function resolveAreaClimateTarget(query: AreaClimateQuery): ResolvedAreaClimateTarget {
  const { parameter, month, months } = query;

  if (!VALID_PARAMETERS.has(parameter)) {
    throw validationError(
      `Unsupported parameter "${parameter}". Valid parameters: ${AREA_CLIMATE_PARAMETERS.join(', ')}.`,
      { reason: 'validation_error', parameter },
    );
  }

  if (!Number.isInteger(month) || month < 1 || month > 12) {
    const detail =
      month === 0
        ? 'month=0 (All Months) is excluded because NCEI disables trend calculations for it; pass a single ending month 1–12.'
        : `month must be an integer from 1 to 12, got ${month}.`;
    throw validationError(detail, { reason: 'validation_error', month });
  }

  if (!Number.isInteger(months) || months < 1 || months > 60) {
    throw validationError(`months must be an integer from 1 to 60, got ${months}.`, {
      reason: 'validation_error',
      months,
    });
  }

  if (parameter === 'pdsi' && months > 1) {
    throw validationError(
      'Palmer Drought Severity Index (pdsi) is only offered for a 1-month timescale (months=1); NCEI does not publish multi-month pdsi series.',
      { reason: 'validation_error', parameter, months },
    );
  }

  const trimmed = query.locationId.trim();
  if (!trimmed) {
    throw validationError(
      'locationId must not be empty. Pass FIPS:US, CLIM:101–109, FIPS:{SS}, CLIM:{SS}{DD}, FIPS:{SS}{CCC}, or globe.',
      { reason: 'validation_error', locationId: query.locationId },
    );
  }

  const normalization = (canonical: string) =>
    query.locationId !== canonical ? { normalizedFrom: query.locationId } : {};

  if (GLOBE_PATTERN.test(trimmed)) {
    if (!GLOBAL_PARAMETERS.has(parameter)) {
      throw validationError(
        `Parameter "${parameter}" is not available for locationId "globe". NCEI Global Time Series supports only "tavg" (1850+ °C departures) and "pcp" (1979+ mm precipitation).`,
        { reason: 'validation_error', locationId: 'globe', parameter },
      );
    }
    const canonical = 'globe';
    return {
      locationId: canonical,
      ...normalization(canonical),
      scope: 'global',
      path: `/global/time-series/globe/${parameter}/land_ocean/${months}/${month}/data.json`,
      // Global tavg uses a fixed 1901–2000 baseline and omits base_prd; global pcp uses 1991–2020.
      queryString: parameter === 'pcp' ? BASE_PERIOD_HAWAII_AND_GLOBAL_PCP : '',
      isContiguousUs: false,
      isDistrictOfColumbia: false,
    };
  }

  if (NATIONAL_PATTERN.test(trimmed)) {
    const canonical = 'FIPS:US';
    return {
      locationId: canonical,
      ...normalization(canonical),
      scope: 'national',
      path: `/national/time-series/110/${parameter}/${months}/${month}/data.json`,
      queryString: BASE_PERIOD_CONUS,
      isContiguousUs: true,
      isDistrictOfColumbia: false,
    };
  }

  const regionalCode = REGIONAL_PATTERN.exec(trimmed)?.[1];
  if (regionalCode) {
    const numericCode = Number(regionalCode);
    if (numericCode < 101 || numericCode > 109) {
      throw validationError(
        `Unknown NOAA climate region "CLIM:${regionalCode}". Valid climate region IDs are CLIM:101 through CLIM:109.`,
        { reason: 'validation_error', locationId: trimmed },
      );
    }
    const canonical = `CLIM:${regionalCode}`;
    return {
      locationId: canonical,
      ...normalization(canonical),
      scope: 'regional',
      path: `/regional/time-series/${regionalCode}/${parameter}/${months}/${month}/data.json`,
      queryString: BASE_PERIOD_CONUS,
      isContiguousUs: false,
      isDistrictOfColumbia: false,
    };
  }

  const [, divStateFips, divCode] = DIVISIONAL_PATTERN.exec(trimmed) ?? [];
  if (divStateFips && divCode) {
    const state = requireStateFips(divStateFips, trimmed);
    if (state.nClimDiv === undefined) {
      throw validationError(
        `District of Columbia has no climate divisions in NCEI Climate at a Glance; query FIPS:11 or FIPS:11001 instead.`,
        { reason: 'validation_error', locationId: trimmed, stateFips: divStateFips },
      );
    }
    if (divCode === '00') {
      throw validationError(
        `Climate division code "00" in "${trimmed}" is invalid; division numbers start at 01.`,
        { reason: 'validation_error', locationId: trimmed },
      );
    }
    assertStateSupportsParameter(state, parameter);
    const canonical = `CLIM:${divStateFips}${divCode}`;
    const nClimDivPadded = String(state.nClimDiv).padStart(2, '0');
    return {
      locationId: canonical,
      ...normalization(canonical),
      scope: 'divisional',
      path: `/divisional/time-series/${nClimDivPadded}${divCode}/${parameter}/${months}/${month}/data.json`,
      queryString: stateBasePeriodQuery(divStateFips),
      stateFips: divStateFips,
      isContiguousUs: false,
      isDistrictOfColumbia: false,
    };
  }

  const statewideFips = STATEWIDE_PATTERN.exec(trimmed)?.[1];
  if (statewideFips) {
    const state = requireStateFips(statewideFips, trimmed);
    assertStateSupportsParameter(state, parameter);
    const canonical = `FIPS:${statewideFips}`;
    if (state.nClimDiv === undefined) {
      // /statewide/time-series/49/... returns 404 HTML; NCEI serves DC only via county MD-511.
      return {
        locationId: canonical,
        ...normalization(canonical),
        scope: 'county',
        path: `/county/time-series/MD-511/${parameter}/${months}/${month}/data.json`,
        queryString: BASE_PERIOD_CONUS,
        stateFips: statewideFips,
        isContiguousUs: false,
        isDistrictOfColumbia: true,
      };
    }
    return {
      locationId: canonical,
      ...normalization(canonical),
      scope: 'statewide',
      path: `/statewide/time-series/${state.nClimDiv}/${parameter}/${months}/${month}/data.json`,
      queryString: stateBasePeriodQuery(statewideFips),
      stateFips: statewideFips,
      isContiguousUs: false,
      isDistrictOfColumbia: false,
    };
  }

  const [, countyStateFips, countyCode] = COUNTY_PATTERN.exec(trimmed) ?? [];
  if (countyStateFips && countyCode) {
    const state = requireStateFips(countyStateFips, trimmed);
    if (countyCode === '000') {
      throw validationError(
        `County code "000" in "${trimmed}" is invalid; county FIPS codes are 001–999.`,
        { reason: 'validation_error', locationId: trimmed },
      );
    }
    assertStateSupportsParameter(state, parameter);
    const canonical = `FIPS:${countyStateFips}${countyCode}`;
    if (state.fips === '11') {
      if (countyCode !== '001') {
        throw validationError(
          `District of Columbia has only one county code (FIPS:11001, or statewide alias FIPS:11); "${trimmed}" is not valid.`,
          { reason: 'validation_error', locationId: trimmed, stateFips: countyStateFips },
        );
      }
      return {
        locationId: canonical,
        ...normalization(canonical),
        scope: 'county',
        path: `/county/time-series/MD-511/${parameter}/${months}/${month}/data.json`,
        queryString: BASE_PERIOD_CONUS,
        stateFips: countyStateFips,
        isContiguousUs: false,
        isDistrictOfColumbia: true,
      };
    }
    return {
      locationId: canonical,
      ...normalization(canonical),
      scope: 'county',
      path: `/county/time-series/${state.postal}-${countyCode}/${parameter}/${months}/${month}/data.json`,
      queryString: stateBasePeriodQuery(countyStateFips),
      stateFips: countyStateFips,
      isContiguousUs: false,
      isDistrictOfColumbia: false,
    };
  }

  throw validationError(
    `Invalid locationId "${query.locationId}". Expected one of: FIPS:US (Contiguous U.S.), CLIM:101–109 (climate region), FIPS:{SS} (state), CLIM:{SS}{DD} (climate division), FIPS:{SS}{CCC} (county), or globe.`,
    { reason: 'validation_error', locationId: query.locationId },
  );
}
