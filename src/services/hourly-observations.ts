/**
 * @fileoverview Single-station Local Climatological Data Version 2 (LCDv2)
 * sub-daily observations from NCEI's keyless Access Data Service.
 * @module services/hourly-observations
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { ACCESS_DATA_URL, fetchAccessRows } from './access-data.js';

/** Official NCEI dataset DOI for Local Climatological Data Version 2. */
export const LCDV2_DOI = 'doi:10.25921/96dw-mb77' as const;

/** Eight core hourly elements requested when callers omit `datatypeId`. */
export const DEFAULT_HOURLY_DATATYPES = [
  'HourlyDryBulbTemperature',
  'HourlyDewPointTemperature',
  'HourlyRelativeHumidity',
  'HourlyWindSpeed',
  'HourlyWindGustSpeed',
  'HourlyWindDirection',
  'HourlyVisibility',
  'HourlyPrecipitation',
] as const;

/** Fourteen numeric hourly elements whose cells parse into {@link HourlyCell}. */
const NUMERIC_HOURLY_DATATYPES = [
  ...DEFAULT_HOURLY_DATATYPES,
  'HourlyWetBulbTemperature',
  'HourlyStationPressure',
  'HourlySeaLevelPressure',
  'HourlyAltimeterSetting',
  'HourlyPressureChange',
  'HourlyPressureTendency',
] as const;

/** Three text hourly elements preserved verbatim without numeric parsing. */
const TEXT_HOURLY_DATATYPES = ['HourlySkyConditions', 'HourlyPresentWeatherType', 'REM'] as const;

/** Closed enum of 17 verified LCDv2 hourly datatypes (unknown IDs fail locally). */
export const HourlyDatatype = z.enum([...NUMERIC_HOURLY_DATATYPES, ...TEXT_HOURLY_DATATYPES]);
export type HourlyDatatype = z.infer<typeof HourlyDatatype>;
export type NumericHourlyDatatype = (typeof NUMERIC_HOURLY_DATATYPES)[number];
export type TextHourlyDatatype = (typeof TEXT_HOURLY_DATATYPES)[number];
export type HourlyUnits = 'metric' | 'standard';

const NUMERIC_SET: ReadonlySet<string> = new Set(NUMERIC_HOURLY_DATATYPES);

/** Narrow a verified {@link HourlyDatatype} to one of the 14 numeric fields. */
export function isNumericHourlyDatatype(code: HourlyDatatype): code is NumericHourlyDatatype {
  return NUMERIC_SET.has(code);
}

/**
 * Verified metric and US standard labels for every LCDv2 field that carries a
 * measurement unit or code scale. `HourlyPresentWeatherType` and `REM` are
 * coded/free text and intentionally omitted rather than assigned synthetic units.
 *
 * `HourlyPressureTendency` carries WMO codes 0–8 plus NCEI's code 9 (missing /
 * undetermined, emitted on FM-12 synoptic rows where `50xxx` occurs).
 */
const UNIT_LABELS: Record<HourlyUnits, Partial<Record<HourlyDatatype, string>>> = {
  metric: {
    HourlyDryBulbTemperature: '°C',
    HourlyDewPointTemperature: '°C',
    HourlyWetBulbTemperature: '°C',
    HourlyRelativeHumidity: '%',
    HourlyWindSpeed: 'm/s',
    HourlyWindGustSpeed: 'm/s',
    HourlyWindDirection: '°',
    HourlyVisibility: 'km',
    HourlyPrecipitation: 'mm',
    HourlyStationPressure: 'hPa',
    HourlySeaLevelPressure: 'hPa',
    HourlyAltimeterSetting: 'hPa',
    HourlyPressureChange: 'hPa',
    HourlyPressureTendency: 'WMO 0–8 (9 missing)',
    HourlySkyConditions: '100 m (cloud base)',
  },
  standard: {
    HourlyDryBulbTemperature: '°F',
    HourlyDewPointTemperature: '°F',
    HourlyWetBulbTemperature: '°F',
    HourlyRelativeHumidity: '%',
    HourlyWindSpeed: 'mph',
    HourlyWindGustSpeed: 'mph',
    HourlyWindDirection: '°',
    HourlyVisibility: 'mi',
    HourlyPrecipitation: 'in',
    HourlyStationPressure: 'inHg',
    HourlySeaLevelPressure: 'inHg',
    HourlyAltimeterSetting: 'inHg',
    HourlyPressureChange: 'inHg',
    HourlyPressureTendency: 'WMO 0–8 (9 missing)',
    HourlySkyConditions: '100 ft (cloud base)',
  },
};

/**
 * Parsed value and quality/measurement flags for one numeric LCDv2 cell.
 * Plain finite numbers carry only `value`; decorated, sentinel, or unrecognized
 * cells preserve `raw` and omit `value` whenever no numeric measurement exists.
 */
export interface HourlyCell {
  erroneous?: true;
  raw?: string;
  suspect?: true;
  trace?: true;
  value?: number;
  variable?: true;
}

/** One validated non-summary sub-daily observation row. */
export interface HourlyObservationRow {
  cells: Partial<Record<NumericHourlyDatatype, HourlyCell>>;
  date: string;
  rawCells: Partial<Record<NumericHourlyDatatype, string>>;
  reportType?: string;
  text: Partial<Record<TextHourlyDatatype, string>>;
}

export interface HourlyQuery {
  datatypeId: readonly HourlyDatatype[];
  endDate: string;
  startDate: string;
  stationId: string;
  units: HourlyUnits;
}

/** Bare calendar date (`YYYY-MM-DD`) or zone-naive local standard timestamp (`YYYY-MM-DDTHH:MM:SS`). */
export const HOURLY_DATE_PATTERN =
  /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)?$/;

/** Exact timestamp shape NCEI emits on LCDv2 rows (`YYYY-MM-DDTHH:MM:SS`). */
const HOURLY_TIMESTAMP_PATTERN =
  /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;

/** Disjoint finite decimal branches guarantee linear-time matching with zero backtracking. */
const PLAIN_NUMBER_PATTERN = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

/** Summary report types emitted by LCDv2 that are not sub-daily observations. */
const SUMMARY_REPORT_TYPES = new Set(['SOD', 'SOM']);

/** Reject non-existent calendar dates such as `2024-02-30` or `2023-02-29`. */
export function isRealHourlyCalendarDate(value: string): boolean {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day
  );
}

/** Anchor a bare `YYYY-MM-DD` start date at local standard midnight `T00:00:00`. */
export function hourlyStartBound(value: string): string {
  return value.length === 10 ? `${value}T00:00:00` : value;
}

/** Anchor a bare `YYYY-MM-DD` end date inclusively through `T23:59:59`. */
export function hourlyEndBound(value: string): string {
  return value.length === 10 ? `${value}T23:59:59` : value;
}

/**
 * Parse one LCDv2 numeric cell string into an {@link HourlyCell}.
 *
 * Returns `undefined` for blank/whitespace cells. Sentinel tokens (`T`, `*`,
 * `VRB`) omit `value` rather than coercing to `0`. Trailing `V` (variable) and
 * `s` (suspect) suffixes retain numeric `value` (when the base parses as a
 * finite number), flags, and `raw`. Any other non-numeric text retains `{ raw }`
 * with `value` omitted instead of guessing or throwing.
 */
export function parseHourlyCell(rawValue: string): HourlyCell | undefined {
  const trimmed = rawValue.trim();
  if (!trimmed) return undefined;

  if (PLAIN_NUMBER_PATTERN.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return { value: Object.is(num, -0) ? 0 : num };
    return { raw: trimmed };
  }

  let body = trimmed;
  let suspect: true | undefined;
  let variable: true | undefined;

  if (body.endsWith('s')) {
    suspect = true;
    body = body.slice(0, -1);
  }
  if (body.endsWith('V') && body !== 'V') {
    variable = true;
    body = body.slice(0, -1);
    if (!suspect && body.endsWith('s')) {
      suspect = true;
      body = body.slice(0, -1);
    }
  }

  if (body === 'T' && !variable) {
    return { raw: trimmed, trace: true, ...(suspect && { suspect }) };
  }
  if (body === '*' && !variable) {
    return { raw: trimmed, erroneous: true, ...(suspect && { suspect }) };
  }
  if (body === 'VRB' && !variable) {
    return { raw: trimmed, variable: true, ...(suspect && { suspect }) };
  }
  if ((suspect || variable) && PLAIN_NUMBER_PATTERN.test(body)) {
    const num = Number(body);
    if (Number.isFinite(num)) {
      return {
        value: Object.is(num, -0) ? 0 : num,
        raw: trimmed,
        ...(variable && { variable }),
        ...(suspect && { suspect }),
      };
    }
  }

  return { raw: trimmed };
}

/**
 * Fetch sub-daily LCDv2 observations for one station in a single upstream call.
 *
 * Always sends explicit `units` (`metric` or `standard`) to avoid LCDv2's
 * unformatted `FM-12` bare-float `HourlySkyConditions` leak when `units` is
 * omitted, omits `includeAttributes` (no-op on LCDv2), drops `SOD` and `SOM`
 * summary rows, preserves duplicate timestamps (such as DST fall-back), and
 * sorts stably by `date`.
 */
export async function hourlyObservations(query: HourlyQuery, ctx: Context) {
  const { stationId, startDate, endDate, datatypeId, units } = query;
  const startBound = hourlyStartBound(startDate);
  const endBound = hourlyEndBound(endDate);
  const params = new URLSearchParams({
    dataset: 'local-climatological-data-v2',
    stations: stationId,
    dataTypes: datatypeId.join(','),
    startDate,
    endDate,
    units,
    format: 'json',
  });

  const rows = await fetchAccessRows(`${ACCESS_DATA_URL}?${params}`, 'hourly-observations', ctx, {
    allowEmptyBody: true,
  });

  const records: HourlyObservationRow[] = [];
  for (const row of rows) {
    if (row.STATION !== stationId) {
      throw serviceUnavailable('NCEI returned an hourly observation for an unexpected station.', {
        retryable: false,
      });
    }
    const reportType = row.REPORT_TYPE?.trim();
    if (reportType && SUMMARY_REPORT_TYPES.has(reportType)) continue;

    const date = row.DATE;
    if (
      !date ||
      !HOURLY_TIMESTAMP_PATTERN.test(date) ||
      !isRealHourlyCalendarDate(date) ||
      date < startBound ||
      date > endBound
    ) {
      throw serviceUnavailable(
        'NCEI returned an hourly observation with an invalid or out-of-range timestamp.',
        { retryable: false },
      );
    }

    const cells: Partial<Record<NumericHourlyDatatype, HourlyCell>> = {};
    const rawCells: Partial<Record<NumericHourlyDatatype, string>> = {};
    const text: Partial<Record<TextHourlyDatatype, string>> = {};

    for (const code of datatypeId) {
      const value = row[code];
      if (value === undefined) continue;
      if (isNumericHourlyDatatype(code)) {
        const trimmed = value.trim();
        if (!trimmed) continue;
        const parsed = parseHourlyCell(trimmed);
        if (parsed) {
          cells[code] = parsed;
          rawCells[code] = trimmed;
        }
      } else if (value.trim().length > 0) {
        text[code] = value;
      }
    }

    records.push({
      date,
      ...(reportType && { reportType }),
      cells,
      rawCells,
      text,
    });
  }

  // ES2019+ Array.prototype.sort is guaranteed stable, preserving NCEI's order for duplicate timestamps.
  records.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const unitLabels: Record<string, string> = {};
  for (const code of datatypeId) {
    const label = UNIT_LABELS[units][code];
    if (label !== undefined) unitLabels[code] = label;
  }

  return {
    records,
    units,
    unitLabels,
  } as const;
}
