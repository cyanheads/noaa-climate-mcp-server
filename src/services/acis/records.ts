/**
 * @fileoverview ACIS `StnData` station ID normalization, calendar-date range
 * construction (with Gregorian leap-year clamping), request builders, and
 * strict extreme-value parsers for calendar-date and all-time modes.
 * @module services/acis/records
 */

import { z } from '@cyanheads/mcp-ts-core';
import { normalizeGhcnStationId } from '@/mcp-server/tools/definitions/shared/validation.js';
import { THREADEX_BY_SID } from './threadex-catalog.js';
import type {
  AcisElementName,
  DailyRecordsQuery,
  DailyRecordsResult,
  ElementCoverage,
  MoistureExtreme,
  NormalizedAcisStationId,
  TemperatureExtreme,
} from './types.js';

/** The four daily elements queried from ACIS `StnData`, in wire order. */
export const ACIS_ELEMENTS = ['maxt', 'mint', 'pcpn', 'snow'] as const;

/** ACIS `smry` maximum tie list size (`n` is capped at 100 by ACIS). */
export const ALL_TIME_TIE_LIMIT = 100;

/**
 * Fallback start year in calendar-date mode for stations outside the bundled
 * ThreadEx catalog (whose earliest entry begins in 1843). Leading `"M"` rows
 * before each element's `valid_daterange[0]` are ignored.
 */
const DEFAULT_CALENDAR_START_YEAR = 1840;

const THREADEX_ID_PATTERN = /^\s*([A-Za-z0-9]{3,5})thr(?:\s+(?:9|thrdx))?\s*$/i;
const GHCN_ID_PATTERN = /^\s*(?:[Gg][Hh][Cc][Nn][Dd]:)?[A-Za-z]{2}[A-Za-z0-9_]{9}\s*$/;

/** Strict numeric token (integer or decimal, optional leading minus). */
const STRICT_NUMBER_PATTERN = /^-?\d+(?:\.\d+)?$/;

/** Multi-day accumulated value flagged with trailing `A` (e.g. `"0.18A"`). */
const ACCUMULATED_VALUE_PATTERN = /^-?\d+(?:\.\d+)?A$/i;

const ACIS_UNITS = {
  temperature: '°F',
  precipitation: 'in',
  snowfall: 'in',
} as const;

/**
 * Validate and normalize a caller-supplied `stationId` for ACIS `StnData`.
 *
 * Accepts bare or type-suffixed ThreadEx IDs (`DENthr`, `denthr`, `DENthr 9`,
 * `DENthr thrdx`, `PFIP1thr`) normalized to `<UPPER>thr`, and bare or
 * `GHCND:`-prefixed 11-character GHCN-Daily IDs normalized via
 * `normalizeGhcnStationId` (preserving mixed-case legacy CoCoRaHS IDs).
 * Returns `undefined` for foreign CDO namespaces (`COOP:`, `NEXRAD:`, etc.)
 * and malformed identifiers.
 */
export function parseAcisStationId(raw: string): NormalizedAcisStationId | undefined {
  const threadexMatch = THREADEX_ID_PATTERN.exec(raw);
  if (threadexMatch?.[1]) {
    const sid = `${threadexMatch[1].toUpperCase()}thr`;
    return { sid, kind: 'threadex', normalized: raw !== sid };
  }

  if (GHCN_ID_PATTERN.test(raw)) {
    const sid = normalizeGhcnStationId(raw);
    return { sid, kind: 'ghcnd', normalized: raw !== sid };
  }

  return undefined;
}

/** Whether `year` is a Gregorian leap year. */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Whether `(month, day)` is a real Gregorian calendar date (allowing February 29). */
export function isValidMonthDay(month: number, day: number): boolean {
  if (!Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(2024, month - 1, day));
  return probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

/**
 * Compute explicit `sdate` and `edate` bounds for calendar-date mode.
 *
 * ACIS `sdate: "por"` with `interval: [1, 0, 0]` steps from the station's
 * opening month-day rather than the requested date, so explicit dates are
 * required. For February 29, ACIS rejects non-leap `sdate` or `edate` values
 * with `{"error":"invalid sdate/edate"}`, so both ends are clamped to
 * Gregorian leap years.
 */
export function buildCalendarDateRange(
  month: number,
  day: number,
  knownStartYear?: number,
  now: Date = new Date(),
): { sdate: string; edate: string } {
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  let startYear = knownStartYear ?? DEFAULT_CALENDAR_START_YEAR;
  let endYear = now.getUTCFullYear();

  if (month === 2 && day === 29) {
    while (!isLeapYear(startYear)) startYear++;
    while (!isLeapYear(endYear)) endYear--;
  }

  if (startYear > endYear) startYear = endYear;

  return {
    sdate: `${startYear}-${mm}-${dd}`,
    edate: `${endYear}-${mm}-${dd}`,
  };
}

/** Build the single `POST /StnData` payload for calendar-date mode. */
export function buildCalendarDateRequest(
  query: DailyRecordsQuery & { readonly month: number; readonly day: number },
  now: Date = new Date(),
) {
  const knownStart = query.knownStartYear ?? THREADEX_BY_SID.get(query.stationId)?.startYear;
  const { sdate, edate } = buildCalendarDateRange(query.month, query.day, knownStart, now);
  return {
    range: { sdate, edate },
    payload: {
      sid: query.stationId,
      sdate,
      edate,
      meta: ['name', 'state', 'sids', 'valid_daterange'],
      elems: ACIS_ELEMENTS.map((name) => ({
        name,
        interval: [1, 0, 0],
        duration: 1,
      })),
    },
  };
}

/**
 * Build the single `POST /StnData` payload for all-time period-of-record mode.
 *
 * ACIS requires `smry_only: 1` on every `elem` object (a top-level `smry_only`
 * is ignored and returns the entire daily series). Grouping `max`/`min` under
 * `maxt` and `mint` keeps 4 elements aligned 1-to-1 with `meta.valid_daterange`.
 */
export function buildAllTimeRequest(query: DailyRecordsQuery) {
  return {
    sid: query.stationId,
    sdate: 'por',
    edate: 'por',
    meta: ['name', 'state', 'sids', 'valid_daterange'],
    elems: [
      {
        name: 'maxt',
        interval: 'dly',
        duration: 1,
        smry: [
          { reduce: 'max', add: 'date', n: ALL_TIME_TIE_LIMIT },
          { reduce: 'min', add: 'date', n: ALL_TIME_TIE_LIMIT },
        ],
        smry_only: 1,
      },
      {
        name: 'mint',
        interval: 'dly',
        duration: 1,
        smry: [
          { reduce: 'min', add: 'date', n: ALL_TIME_TIE_LIMIT },
          { reduce: 'max', add: 'date', n: ALL_TIME_TIE_LIMIT },
        ],
        smry_only: 1,
      },
      {
        name: 'pcpn',
        interval: 'dly',
        duration: 1,
        smry: { reduce: 'max', add: 'date', n: ALL_TIME_TIE_LIMIT },
        smry_only: 1,
      },
      {
        name: 'snow',
        interval: 'dly',
        duration: 1,
        smry: { reduce: 'max', add: 'date', n: ALL_TIME_TIE_LIMIT },
        smry_only: 1,
      },
    ],
  };
}

const AcisValidDateRangeEntrySchema = z.union([z.tuple([]), z.tuple([z.string(), z.string()])]);

const AcisMetaSchema = z.object({
  name: z.string().optional(),
  state: z.string().optional(),
  sids: z.array(z.string()).optional(),
  valid_daterange: z.array(AcisValidDateRangeEntrySchema).optional(),
});

/** Validated shape of an ACIS `StnData` calendar-date JSON response. */
export const AcisCalendarResponseSchema = z.object({
  meta: AcisMetaSchema.optional(),
  data: z.array(z.array(z.string()).min(5)),
});

export type AcisCalendarResponse = z.infer<typeof AcisCalendarResponseSchema>;

const AcisSmryPairSchema = z.tuple([z.string(), z.string()]);
const AcisSmrySeriesSchema = z.union([z.literal('M'), z.array(AcisSmryPairSchema)]);

/** Validated shape of an ACIS `StnData` all-time `smry_only` JSON response. */
export const AcisAllTimeResponseSchema = z.object({
  meta: AcisMetaSchema.optional(),
  smry: z.tuple([
    z.tuple([AcisSmrySeriesSchema, AcisSmrySeriesSchema]),
    z.tuple([AcisSmrySeriesSchema, AcisSmrySeriesSchema]),
    AcisSmrySeriesSchema,
    AcisSmrySeriesSchema,
  ]),
});

export type AcisAllTimeResponse = z.infer<typeof AcisAllTimeResponseSchema>;

/** Parse a strictly numeric ACIS value string, normalizing `-0` to `0`. */
function parseStrictNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!STRICT_NUMBER_PATTERN.test(trimmed)) return undefined;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return undefined;
  return value === 0 ? 0 : value;
}

/** Deduplicate and sort ISO dates descending (most recent first). */
function sortDatesDesc(dates: readonly string[]): string[] {
  return [...new Set(dates)].sort((a, b) => b.localeCompare(a));
}

/** Determine whether the station is a ThreadEx multi-station thread from `meta.sids` or ID shape. */
function resolveIsThreaded(stationId: string, sids: readonly string[] | undefined): boolean {
  if (sids && sids.length > 0) {
    return sids.some((entry) => THREADEX_ID_PATTERN.test(entry));
  }
  return THREADEX_BY_SID.has(stationId) || THREADEX_ID_PATTERN.test(stationId);
}

type ElementDateRangeInfo =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'range'; readonly start: string; readonly end: string }
  | { readonly kind: 'absent' };

/** Read a single element's valid date range tuple, distinguishing empty `[]` from absent. */
function readElementDateRange(
  validDateRange: readonly (readonly [] | readonly [string, string])[] | undefined,
  index: number,
): ElementDateRangeInfo {
  const entry = validDateRange?.[index];
  if (entry === undefined) return { kind: 'absent' };
  if (entry.length === 0) return { kind: 'unavailable' };
  return { kind: 'range', start: entry[0], end: entry[1] };
}

/** Parse an ACIS calendar-date `StnData` payload into extremes and per-element coverage. */
export function parseCalendarDateResponse(
  raw: AcisCalendarResponse,
  query: DailyRecordsQuery & { readonly month: number; readonly day: number },
  range: { readonly sdate: string; readonly edate: string },
): DailyRecordsResult {
  const mm = String(query.month).padStart(2, '0');
  const dd = String(query.day).padStart(2, '0');
  const targetSuffix = `-${mm}-${dd}`;
  // ACIS steps Feb 29 requests onto Feb 28 in non-leap years (including 1900); drop them.
  const rows = raw.data.filter((row) => row[0]?.endsWith(targetSuffix));

  const unavailableElements: AcisElementName[] = [];
  const excludedAccumulated: Partial<Record<AcisElementName, number>> = {};
  const validDateRange: {
    maxt?: ElementCoverage;
    mint?: ElementCoverage;
    pcpn?: ElementCoverage;
    snow?: ElementCoverage;
  } = {};

  let recordHigh: TemperatureExtreme | undefined;
  let lowestHigh: TemperatureExtreme | undefined;
  let recordLow: TemperatureExtreme | undefined;
  let highestLow: TemperatureExtreme | undefined;
  let maxPrecipitation: MoistureExtreme | undefined;
  let maxSnowfall: MoistureExtreme | undefined;

  for (const [elemIndex, elem] of ACIS_ELEMENTS.entries()) {
    const rangeInfo = readElementDateRange(raw.meta?.valid_daterange, elemIndex);
    if (rangeInfo.kind === 'unavailable') {
      unavailableElements.push(elem);
      continue;
    }

    const isMoisture = elem === 'pcpn' || elem === 'snow';
    const colIndex = elemIndex + 1;

    let observedYears = 0;
    let missingYears = 0;
    let excludedAccum = 0;

    // Temperature tracking
    let maxTemp: number | undefined;
    let maxTempDates: string[] = [];
    let minTemp: number | undefined;
    let minTempDates: string[] = [];

    // Moisture tracking: measurable (> 0) > trace ("T") > zero (0)
    let maxMeasurable: number | undefined;
    let maxMeasurableDates: string[] = [];
    const traceDates: string[] = [];
    let hasZero = false;

    for (const row of rows) {
      const date = row[0] ?? '';
      const cell = (row[colIndex] ?? '').trim();
      const inRange =
        rangeInfo.kind === 'range' ? date >= rangeInfo.start && date <= rangeInfo.end : true;

      if (ACCUMULATED_VALUE_PATTERN.test(cell)) {
        excludedAccum++;
        continue;
      }

      if (isMoisture && cell === 'T') {
        observedYears++;
        traceDates.push(date);
        continue;
      }

      const num = parseStrictNumber(cell);
      if (num === undefined) {
        // Excludes M, S, and any other non-numeric flag; count missing only within valid_daterange.
        if (inRange) missingYears++;
        continue;
      }

      observedYears++;

      if (isMoisture) {
        if (num > 0) {
          if (maxMeasurable === undefined || num > maxMeasurable) {
            maxMeasurable = num;
            maxMeasurableDates = [date];
          } else if (num === maxMeasurable) {
            maxMeasurableDates.push(date);
          }
        } else if (num === 0) {
          hasZero = true;
        }
      } else {
        if (maxTemp === undefined || num > maxTemp) {
          maxTemp = num;
          maxTempDates = [date];
        } else if (num === maxTemp) {
          maxTempDates.push(date);
        }

        if (minTemp === undefined || num < minTemp) {
          minTemp = num;
          minTempDates = [date];
        } else if (num === minTemp) {
          minTempDates.push(date);
        }
      }
    }

    if (excludedAccum > 0) {
      excludedAccumulated[elem] = excludedAccum;
    }

    if (rangeInfo.kind === 'range') {
      validDateRange[elem] = {
        start: rangeInfo.start,
        end: rangeInfo.end,
        observedYears,
        missingYears,
        ...(excludedAccum > 0 && { excludedAccumulatedCount: excludedAccum }),
      };
    }

    if (elem === 'maxt' && maxTemp !== undefined && minTemp !== undefined) {
      recordHigh = { value: maxTemp, dates: sortDatesDesc(maxTempDates) };
      lowestHigh = { value: minTemp, dates: sortDatesDesc(minTempDates) };
    } else if (elem === 'mint' && minTemp !== undefined && maxTemp !== undefined) {
      recordLow = { value: minTemp, dates: sortDatesDesc(minTempDates) };
      highestLow = { value: maxTemp, dates: sortDatesDesc(maxTempDates) };
    } else if (isMoisture) {
      let extreme: MoistureExtreme | undefined;
      if (maxMeasurable !== undefined) {
        extreme = { value: maxMeasurable, dates: sortDatesDesc(maxMeasurableDates) };
      } else if (traceDates.length > 0) {
        extreme = { trace: true, dates: sortDatesDesc(traceDates) };
      } else if (hasZero) {
        extreme = { value: 0, dates: [] };
      }
      if (elem === 'pcpn') maxPrecipitation = extreme;
      else maxSnowfall = extreme;
    }
  }

  return {
    mode: 'calendar_date',
    stationId: query.stationId,
    ...(raw.meta?.name !== undefined && { stationName: raw.meta.name }),
    ...(raw.meta?.state !== undefined && { state: raw.meta.state }),
    isThreaded: resolveIsThreaded(query.stationId, raw.meta?.sids),
    month: query.month,
    day: query.day,
    sdate: range.sdate,
    edate: range.edate,
    units: ACIS_UNITS,
    ...(recordHigh !== undefined && { recordHigh }),
    ...(lowestHigh !== undefined && { lowestHigh }),
    ...(recordLow !== undefined && { recordLow }),
    ...(highestLow !== undefined && { highestLow }),
    ...(maxPrecipitation !== undefined && { maxPrecipitation }),
    ...(maxSnowfall !== undefined && { maxSnowfall }),
    validDateRange,
    unavailableElements,
    excludedAccumulated,
    truncatedTieFields: [],
    zeroMoistureSmryFields: [],
  };
}

interface ParsedSmrySeries {
  readonly excludedAccum: number;
  readonly extreme: TemperatureExtreme | undefined;
  readonly isZeroMoisture: boolean;
}

/** Extract the extreme value, tied dates, and tie-cap truncation flag from one ACIS `smry` series. */
function parseSmrySeries(
  series: 'M' | readonly (readonly [string, string])[],
  direction: 'max' | 'min',
  isMoisture: boolean,
): ParsedSmrySeries {
  if (series === 'M' || series.length === 0) {
    return { extreme: undefined, excludedAccum: 0, isZeroMoisture: false };
  }

  let excludedAccum = 0;
  const valid: { readonly value: number; readonly date: string }[] = [];

  for (const [rawValue, rawDate] of series) {
    const trimmedValue = rawValue.trim();
    const trimmedDate = rawDate.trim();
    if (ACCUMULATED_VALUE_PATTERN.test(trimmedValue)) {
      excludedAccum++;
      continue;
    }
    if (!trimmedDate) continue;
    const value = parseStrictNumber(trimmedValue);
    if (value === undefined) continue;
    valid.push({ value, date: trimmedDate });
  }

  const first = valid[0];
  if (!first) {
    return { extreme: undefined, excludedAccum, isZeroMoisture: false };
  }

  let best = first.value;
  for (const entry of valid) {
    if (direction === 'max' ? entry.value > best : entry.value < best) {
      best = entry.value;
    }
  }

  if (isMoisture && best === 0) {
    return {
      extreme: { value: 0, dates: [] },
      excludedAccum,
      isZeroMoisture: true,
    };
  }

  const tiedDates = sortDatesDesc(
    valid.filter((entry) => entry.value === best).map((entry) => entry.date),
  );
  // ACIS returns top-N ordered by extreme; if all 100 slots stayed at the extreme, more ties may exist.
  const tiesTruncated = series.length >= ALL_TIME_TIE_LIMIT && valid.at(-1)?.value === best;

  return {
    extreme: {
      value: best,
      dates: tiedDates,
      ...(tiesTruncated && { tiesTruncated: true as const }),
    },
    excludedAccum,
    isZeroMoisture: false,
  };
}

/** Parse an ACIS all-time `smry_only` `StnData` payload into extremes and per-element coverage. */
export function parseAllTimeResponse(
  raw: AcisAllTimeResponse,
  query: DailyRecordsQuery,
): DailyRecordsResult {
  const unavailableElements: AcisElementName[] = [];
  const excludedAccumulated: Partial<Record<AcisElementName, number>> = {};
  const truncatedTieFields: string[] = [];
  const zeroMoistureSmryFields: ('maxPrecipitation' | 'maxSnowfall')[] = [];
  const validDateRange: {
    maxt?: ElementCoverage;
    mint?: ElementCoverage;
    pcpn?: ElementCoverage;
    snow?: ElementCoverage;
  } = {};

  const elemRanges = ACIS_ELEMENTS.map((elem, index) => {
    const info = readElementDateRange(raw.meta?.valid_daterange, index);
    if (info.kind === 'unavailable') unavailableElements.push(elem);
    return info;
  });

  const [maxtPair, mintPair, pcpnSeries, snowSeries] = raw.smry;

  let recordHigh: TemperatureExtreme | undefined;
  let lowestHigh: TemperatureExtreme | undefined;
  let recordLow: TemperatureExtreme | undefined;
  let highestLow: TemperatureExtreme | undefined;
  let maxPrecipitation: MoistureExtreme | undefined;
  let maxSnowfall: MoistureExtreme | undefined;

  const recordElementCoverage = (
    elem: AcisElementName,
    rangeInfo: ElementDateRangeInfo | undefined,
    accum: number,
  ) => {
    if (accum > 0) excludedAccumulated[elem] = accum;
    if (rangeInfo?.kind === 'range') {
      validDateRange[elem] = {
        start: rangeInfo.start,
        end: rangeInfo.end,
        ...(accum > 0 && { excludedAccumulatedCount: accum }),
      };
    }
  };

  if (elemRanges[0]?.kind !== 'unavailable') {
    const high = parseSmrySeries(maxtPair[0], 'max', false);
    const low = parseSmrySeries(maxtPair[1], 'min', false);
    recordElementCoverage('maxt', elemRanges[0], high.excludedAccum + low.excludedAccum);
    if (high.extreme) {
      recordHigh = high.extreme;
      if (recordHigh.tiesTruncated) truncatedTieFields.push('recordHigh');
    }
    if (low.extreme) {
      lowestHigh = low.extreme;
      if (lowestHigh.tiesTruncated) truncatedTieFields.push('lowestHigh');
    }
  }

  if (elemRanges[1]?.kind !== 'unavailable') {
    const low = parseSmrySeries(mintPair[0], 'min', false);
    const high = parseSmrySeries(mintPair[1], 'max', false);
    recordElementCoverage('mint', elemRanges[1], low.excludedAccum + high.excludedAccum);
    if (low.extreme) {
      recordLow = low.extreme;
      if (recordLow.tiesTruncated) truncatedTieFields.push('recordLow');
    }
    if (high.extreme) {
      highestLow = high.extreme;
      if (highestLow.tiesTruncated) truncatedTieFields.push('highestLow');
    }
  }

  if (elemRanges[2]?.kind !== 'unavailable') {
    const pcpn = parseSmrySeries(pcpnSeries, 'max', true);
    recordElementCoverage('pcpn', elemRanges[2], pcpn.excludedAccum);
    if (pcpn.extreme) {
      maxPrecipitation = pcpn.extreme;
      if (maxPrecipitation.tiesTruncated) truncatedTieFields.push('maxPrecipitation');
      if (pcpn.isZeroMoisture) zeroMoistureSmryFields.push('maxPrecipitation');
    }
  }

  if (elemRanges[3]?.kind !== 'unavailable') {
    const snow = parseSmrySeries(snowSeries, 'max', true);
    recordElementCoverage('snow', elemRanges[3], snow.excludedAccum);
    if (snow.extreme) {
      maxSnowfall = snow.extreme;
      if (maxSnowfall.tiesTruncated) truncatedTieFields.push('maxSnowfall');
      if (snow.isZeroMoisture) zeroMoistureSmryFields.push('maxSnowfall');
    }
  }

  return {
    mode: 'all_time',
    stationId: query.stationId,
    ...(raw.meta?.name !== undefined && { stationName: raw.meta.name }),
    ...(raw.meta?.state !== undefined && { state: raw.meta.state }),
    isThreaded: resolveIsThreaded(query.stationId, raw.meta?.sids),
    sdate: 'por',
    edate: 'por',
    units: ACIS_UNITS,
    ...(recordHigh !== undefined && { recordHigh }),
    ...(lowestHigh !== undefined && { lowestHigh }),
    ...(recordLow !== undefined && { recordLow }),
    ...(highestLow !== undefined && { highestLow }),
    ...(maxPrecipitation !== undefined && { maxPrecipitation }),
    ...(maxSnowfall !== undefined && { maxSnowfall }),
    validDateRange,
    unavailableElements,
    excludedAccumulated,
    truncatedTieFields,
    zeroMoistureSmryFields,
  };
}
