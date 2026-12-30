/**
 * @fileoverview Series key parsing, missing-value filtering, OLS decadal trend,
 * dual competition ranking, tie detection, and record extremes for Climate at a
 * Glance payloads.
 * @module services/area-climate/stats
 */

import { notFound, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type {
  AreaClimateEntry,
  AreaClimateParameter,
  AreaClimateScope,
  AreaClimateSummary,
  ParsedAreaClimateSeries,
} from './types.js';

/** Raw per-year entry shape returned inside NCEI's `data` object. */
export interface RawAreaClimatePoint {
  departure?: number | null | undefined;
  pctavg?: number | null | undefined;
  value?: number | null | undefined;
}

/** Raw upstream `description` metadata block. */
export interface RawAreaClimateDescription {
  base_period?: string | null | undefined;
  base_period_average?: number | null | undefined;
  title: string;
  units?: string | null | undefined;
}

const GLOBAL_YEAR_KEY_PATTERN = /^([1-9]\d{3})$/;
const US_YEAR_MONTH_KEY_PATTERN = /^([1-9]\d{3})(0[1-9]|1[0-2])$/;

/** Convert `-0` (present in NCEI global temperature JSON) to `+0`. */
function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

/** Round to 4 decimal places while suppressing `-0`. */
function round4(value: number): number {
  return normalizeZero(Math.round(value * 10_000) / 10_000);
}

/** Parse one `data` object key to its calendar year according to scope. */
function parseSeriesYear(key: string, scope: AreaClimateScope, expectedMonth: number): number {
  if (scope === 'global') {
    const match = GLOBAL_YEAR_KEY_PATTERN.exec(key);
    if (!match) {
      throw serviceUnavailable(
        `NCEI Climate at a Glance returned an unexpected global year key "${key}".`,
        { retryable: false },
      );
    }
    return Number(match[1]);
  }

  const match = US_YEAR_MONTH_KEY_PATTERN.exec(key);
  if (!match || Number(match[2]) !== expectedMonth) {
    throw serviceUnavailable(
      `NCEI Climate at a Glance returned an unexpected US period key "${key}" for ending month ${expectedMonth}.`,
      { retryable: false },
    );
  }
  return Number(match[1]);
}

/**
 * Ordinary least-squares linear trend expressed per decade (slope * 10).
 *
 * Returns `undefined` when fewer than 2 valid data points exist or all x-values
 * are identical.
 */
export function computeTrendPerDecade(
  years: readonly number[],
  values: readonly number[],
): number | undefined {
  const count = years.length;
  if (count < 2 || count !== values.length) return undefined;

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < count; i++) {
    sumX += years[i] as number;
    sumY += values[i] as number;
  }
  const meanX = sumX / count;
  const meanY = sumY / count;

  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < count; i++) {
    const dx = (years[i] as number) - meanX;
    numerator += dx * ((values[i] as number) - meanY);
    denominator += dx * dx;
  }
  if (denominator === 0) return undefined;
  return round4((numerator / denominator) * 10);
}

/**
 * Parse a validated NCEI payload into a sorted valid series and decadal trend.
 *
 * Missing entries are filtered strictly by `null` / `undefined` / non-finite on
 * the primary numeric field (`departure` for `globe` `tavg`, `value` for every
 * other scope/parameter). Numeric thresholds such as `<= -99` are never used as
 * missing sentinels because legitimate heating degree-day departures reach well
 * below `-100`.
 */
export function parseAreaClimateSeries(
  description: RawAreaClimateDescription,
  rawData: Record<string, RawAreaClimatePoint | null>,
  scope: AreaClimateScope,
  parameter: AreaClimateParameter,
  expectedMonth: number,
): ParsedAreaClimateSeries {
  const usesDepartureAsPrimary = scope === 'global' && parameter === 'tavg';
  const rows: Array<{ entry: AreaClimateEntry; primary: number }> = [];
  const seenYears = new Set<number>();

  for (const [key, point] of Object.entries(rawData)) {
    const year = parseSeriesYear(key, scope, expectedMonth);
    if (seenYears.has(year)) {
      throw serviceUnavailable(
        `NCEI Climate at a Glance returned duplicate year ${year} in the time series.`,
        { retryable: false },
      );
    }
    seenYears.add(year);

    if (point === null) continue;

    const rawPrimary = usesDepartureAsPrimary ? point.departure : point.value;
    if (typeof rawPrimary !== 'number' || !Number.isFinite(rawPrimary)) continue;

    const primary = normalizeZero(rawPrimary);
    const entry: AreaClimateEntry = { year };

    if (typeof point.value === 'number' && Number.isFinite(point.value)) {
      entry.value = normalizeZero(point.value);
    }
    if (typeof point.departure === 'number' && Number.isFinite(point.departure)) {
      entry.departure = normalizeZero(point.departure);
    }
    if (typeof point.pctavg === 'number' && Number.isFinite(point.pctavg)) {
      entry.pctAvg = normalizeZero(point.pctavg);
    }

    rows.push({ entry, primary });
  }

  if (rows.length === 0) {
    throw serviceUnavailable('NCEI Climate at a Glance returned no valid observations.', {
      retryable: false,
    });
  }

  rows.sort((a, b) => a.entry.year - b.entry.year);

  const entries = rows.map((row) => row.entry);
  const primaryValues = rows.map((row) => row.primary);
  const years = entries.map((entry) => entry.year);
  const trendPerDecade = computeTrendPerDecade(years, primaryValues);

  const units = description.units?.trim() || undefined;
  const basePeriod = description.base_period?.trim() || undefined;
  const basePeriodAverage =
    typeof description.base_period_average === 'number' &&
    Number.isFinite(description.base_period_average)
      ? normalizeZero(description.base_period_average)
      : undefined;

  return {
    title: description.title.trim(),
    ...(units !== undefined && { units }),
    ...(basePeriod !== undefined && { basePeriod }),
    ...(basePeriodAverage !== undefined && { basePeriodAverage }),
    ...(trendPerDecade !== undefined && { trendPerDecade }),
    entries,
    primaryValues,
  };
}

/**
 * Summarize a target year (defaulting to the latest valid year) with dual
 * standard competition ranks, ties, and record highs/lows.
 *
 * Throws `NotFound` (`data.reason: 'year_out_of_range'`) naming the available
 * `[firstYear, lastYear]` span when `requestedYear` is absent from the valid
 * series.
 */
export function summarizeAreaClimateYear(
  parsed: ParsedAreaClimateSeries,
  requestedYear?: number,
): AreaClimateSummary {
  const { entries, primaryValues } = parsed;
  const totalYears = entries.length;
  const firstYear = (entries[0] as AreaClimateEntry).year;
  const lastYear = (entries[totalYears - 1] as AreaClimateEntry).year;
  const targetYear = requestedYear ?? lastYear;

  const targetIndex = entries.findIndex((entry) => entry.year === targetYear);
  if (targetIndex === -1) {
    throw notFound(
      `Year ${targetYear} is not available in this series (valid data covers ${firstYear}–${lastYear}).`,
      { reason: 'year_out_of_range', requestedYear: targetYear, firstYear, lastYear },
    );
  }

  const targetEntry = entries[targetIndex] as AreaClimateEntry;
  const targetPrimary = primaryValues[targetIndex] as number;

  let higherCount = 0;
  let lowerCount = 0;
  const tiedYears: number[] = [];

  let maxVal = Number.NEGATIVE_INFINITY;
  let maxYears: number[] = [];
  let minVal = Number.POSITIVE_INFINITY;
  let minYears: number[] = [];

  for (let i = 0; i < totalYears; i++) {
    const entry = entries[i] as AreaClimateEntry;
    const value = primaryValues[i] as number;

    if (value > targetPrimary) {
      higherCount++;
    } else if (value < targetPrimary) {
      lowerCount++;
    } else if (entry.year !== targetYear) {
      tiedYears.push(entry.year);
    }

    if (value > maxVal) {
      maxVal = value;
      maxYears = [entry.year];
    } else if (value === maxVal) {
      maxYears.push(entry.year);
    }

    if (value < minVal) {
      minVal = value;
      minYears = [entry.year];
    } else if (value === minVal) {
      minYears.push(entry.year);
    }
  }

  return {
    year: targetEntry.year,
    ...(targetEntry.value !== undefined && { value: targetEntry.value }),
    ...(targetEntry.departure !== undefined && { departure: targetEntry.departure }),
    ...(targetEntry.pctAvg !== undefined && { pctAvg: targetEntry.pctAvg }),
    rankHighest: 1 + higherCount,
    rankLowest: 1 + lowerCount,
    totalYears,
    tiedYears,
    recordHigh: { value: maxVal, years: maxYears },
    recordLow: { value: minVal, years: minYears },
  };
}
