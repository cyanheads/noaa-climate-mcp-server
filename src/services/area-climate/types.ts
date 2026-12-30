/**
 * @fileoverview Domain types and vocabularies for NCEI Climate at a Glance area time series.
 * @module services/area-climate/types
 */

/** Climate parameters supported by `noaa_climate_get_area_climate`. */
export const AREA_CLIMATE_PARAMETERS = [
  'tavg',
  'tmax',
  'tmin',
  'pcp',
  'hdd',
  'cdd',
  'pdsi',
] as const;

export type AreaClimateParameter = (typeof AREA_CLIMATE_PARAMETERS)[number];

/** Geographic scopes exposed by NCEI Climate at a Glance time-series endpoints. */
export const AREA_CLIMATE_SCOPES = [
  'national',
  'regional',
  'statewide',
  'divisional',
  'county',
  'global',
] as const;

export type AreaClimateScope = (typeof AREA_CLIMATE_SCOPES)[number];

/** Input parameters accepted by {@link AreaClimateService.getAreaClimate}. */
export interface AreaClimateQuery {
  locationId: string;
  month: number;
  months: number;
  parameter: AreaClimateParameter;
  year?: number;
}

/** Validated upstream routing details for a single area-climate request. */
export interface ResolvedAreaClimateTarget {
  /** True for `FIPS:US`, which covers the 48 contiguous U.S. states plus DC (excluding AK/HI). */
  isContiguousUs: boolean;
  /** True for DC (`FIPS:11` / `FIPS:11001`), which NCEI serves via `/county/time-series/MD-511`. */
  isDistrictOfColumbia: boolean;
  /** Canonical locationId (e.g. `FIPS:53033`, `CLIM:5303`, `FIPS:US`, `globe`). */
  locationId: string;
  /** Original caller string when whitespace or casing was normalized; omitted when unchanged. */
  normalizedFrom?: string;
  /** Upstream path relative to the Climate at a Glance root URL (leading slash). */
  path: string;
  /** Query string including leading `?`, or empty string when omitted (`globe` `tavg`). */
  queryString: string;
  /** NCEI Climate at a Glance scope routed to. */
  scope: AreaClimateScope;
  /** Two-digit Census state FIPS code when the target belongs to a state or DC. */
  stateFips?: string;
}

/** One valid yearly observation in an area-climate series. */
export interface AreaClimateEntry {
  /** Departure from the base-period average when reported by NCEI. */
  departure?: number;
  /** Percent of the base-period average (`pctavg`), present on `pcp` series with a base period. */
  pctAvg?: number;
  /** Observed value in series units. Omitted for `globe` `tavg`, which publishes departures only. */
  value?: number;
  year: number;
}

/** Record high or low across all valid years in a series, preserving ties. */
export interface AreaClimateRecord {
  value: number;
  years: number[];
}

/** Rankings, ties, extremes, and values for the target year in a series. */
export interface AreaClimateSummary {
  departure?: number;
  pctAvg?: number;
  rankHighest: number;
  rankLowest: number;
  recordHigh: AreaClimateRecord;
  recordLow: AreaClimateRecord;
  tiedYears: number[];
  totalYears: number;
  value?: number;
  year: number;
}

/** Parsed and cached upstream series, independent of which `year` a caller summarizes. */
export interface ParsedAreaClimateSeries {
  basePeriod?: string;
  basePeriodAverage?: number;
  entries: AreaClimateEntry[];
  /** Primary metric value aligned by index with `entries` (`departure` on `globe` `tavg`, `value` otherwise). */
  primaryValues: number[];
  title: string;
  trendPerDecade?: number;
  units?: string;
}

/** Full response returned by {@link AreaClimateService.getAreaClimate}. */
export interface AreaClimateResult {
  basePeriod?: string;
  basePeriodAverage?: number;
  citation: string;
  isContiguousUs: boolean;
  isDistrictOfColumbia: boolean;
  locationId: string;
  month: number;
  months: number;
  normalizedFrom?: string;
  parameter: AreaClimateParameter;
  scope: AreaClimateScope;
  series: AreaClimateEntry[];
  summary: AreaClimateSummary;
  title: string;
  trendPerDecade?: number;
  units?: string;
}
