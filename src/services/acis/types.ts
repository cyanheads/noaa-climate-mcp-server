/**
 * @fileoverview Types and schemas for RCC-ACIS Web Services (`StnData`) daily
 * weather records and the bundled ThreadEx v21.2 station catalog.
 * @module services/acis/types
 */

/** One station in the bundled ThreadEx v21.2 catalog. */
export interface ThreadExStation {
  /** Alternate display names from `threadex.rcc-acis.org` when they differ from `name`. */
  readonly alternateNames?: readonly string[];
  /** Canonical ACIS `StnMeta` station name (e.g. `Denver Area`). */
  readonly name: string;
  /** Bare ThreadEx station ID (e.g. `DENthr`, `PFIP1thr`). */
  readonly sid: string;
  /** Earliest valid observation year across `maxt`, `mint`, `pcpn`, and `snow`. */
  readonly startYear: number;
  /** Two-letter US state or territory postal code (e.g. `CO`, `PR`, `GU`). */
  readonly state: string;
}

/** Result of matching a `(city, state)` query against the bundled ThreadEx catalog. */
export type ThreadExMatchResult =
  | { readonly kind: 'matched'; readonly station: ThreadExStation }
  | { readonly kind: 'ambiguous'; readonly candidates: readonly ThreadExStation[] }
  | { readonly kind: 'not_found'; readonly stateStations: readonly ThreadExStation[] };

/** Whether a validated station ID addresses a ThreadEx thread or a single GHCN-Daily station. */
export type AcisStationIdKind = 'threadex' | 'ghcnd';

/** Result of normalizing a caller-supplied `stationId` into its bare ACIS form. */
export interface NormalizedAcisStationId {
  readonly kind: AcisStationIdKind;
  /** True when the input was trimmed, stripped of a prefix/type suffix, or case-normalized. */
  readonly normalized: boolean;
  /** Bare canonical ID sent to ACIS `StnData` (e.g. `DENthr`, `PFIP1thr`, `USW00024233`). */
  readonly sid: string;
}

/** The four daily climate elements queried from ACIS `StnData`. */
export type AcisElementName = 'maxt' | 'mint' | 'pcpn' | 'snow';

/** Input to `AcisService.getDailyRecords()`. */
export interface DailyRecordsQuery {
  /** Calendar day (1–31). Present iff `month` is present. */
  readonly day?: number;
  /** Known earliest data year (from the ThreadEx catalog) to tighten calendar-date `sdate`. */
  readonly knownStartYear?: number;
  /** Calendar month (1–12). Present iff `day` is present. */
  readonly month?: number;
  /** Canonical bare station ID (ThreadEx or GHCN-Daily). */
  readonly stationId: string;
}

/** One temperature extreme in degrees Fahrenheit (°F). */
export interface TemperatureExtreme {
  /** ISO calendar dates (`YYYY-MM-DD`) matching `value`, most recent first. */
  readonly dates: string[];
  /** Present in all-time mode when all 100 ACIS summary slots tied on this extreme. */
  readonly tiesTruncated?: true;
  readonly value: number;
}

/** One precipitation or snowfall extreme in inches (or trace). */
export interface MoistureExtreme {
  /** ISO calendar dates (`YYYY-MM-DD`) matching the extreme, most recent first. Empty for `0`. */
  readonly dates: string[];
  /** Present in all-time mode when all 100 ACIS summary slots tied on a non-zero extreme. */
  readonly tiesTruncated?: true;
  /** True in calendar-date mode when trace (`"T"`) is the highest observation on the date. */
  readonly trace?: true;
  /** Extreme in inches. Omitted when `trace` is `true`; `0` when all observations were zero. */
  readonly value?: number;
}

/** Per-element period of record and (in calendar-date mode) completeness counts. */
export interface ElementCoverage {
  readonly end: string;
  readonly excludedAccumulatedCount?: number;
  readonly missingYears?: number;
  readonly observedYears?: number;
  readonly start: string;
}

/** Per-element coverage map returned by `getDailyRecords()`. */
export interface ValidDateRangeMap {
  readonly maxt?: ElementCoverage;
  readonly mint?: ElementCoverage;
  readonly pcpn?: ElementCoverage;
  readonly snow?: ElementCoverage;
}

/** Parsed daily records result returned by `AcisService.getDailyRecords()`. */
export interface DailyRecordsResult {
  readonly day?: number;
  /** Exact `edate` sent to ACIS (ISO date in calendar-date mode, or `'por'` in all-time mode). */
  readonly edate: string;
  /** Per-element counts of excluded `"A"`-suffixed multi-day accumulated cells. */
  readonly excludedAccumulated: Partial<Record<AcisElementName, number>>;
  readonly highestLow?: TemperatureExtreme;
  readonly isThreaded: boolean;
  readonly lowestHigh?: TemperatureExtreme;
  readonly maxPrecipitation?: MoistureExtreme;
  readonly maxSnowfall?: MoistureExtreme;
  readonly mode: 'calendar_date' | 'all_time';
  readonly month?: number;
  readonly recordHigh?: TemperatureExtreme;
  readonly recordLow?: TemperatureExtreme;
  /** Exact `sdate` sent to ACIS (ISO date in calendar-date mode, or `'por'` in all-time mode). */
  readonly sdate: string;
  readonly state?: string;
  readonly stationId: string;
  readonly stationName?: string;
  /** Extreme names whose all-time tie list reached the 100-date ACIS summary limit. */
  readonly truncatedTieFields: string[];
  /** Elements explicitly reported with an empty `valid_daterange` (`[]`) by ACIS. */
  readonly unavailableElements: AcisElementName[];
  readonly units: {
    readonly precipitation: 'in';
    readonly snowfall: 'in';
    readonly temperature: '°F';
  };
  readonly validDateRange: ValidDateRangeMap;
  /** Moisture extremes in all-time mode that returned `0`, where ACIS ranks trace with `0.0`. */
  readonly zeroMoistureSmryFields: ('maxPrecipitation' | 'maxSnowfall')[];
}
