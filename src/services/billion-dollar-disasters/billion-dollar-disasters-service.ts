/**
 * @fileoverview NCEI Billion-Dollar Weather and Climate Disasters client.
 *
 * Reads the two small static CSV exports in NCEI’s retired 1980–2024 archive — the
 * per-event `events-*.csv` and the per-year `time-series-*.csv` — in their
 * national form and in their per-state form, and converts every cost to whole
 * US dollars on the way through.
 *
 * The conversion is the point of this module. NCEI states a cost unit in each
 * file's own preamble and does not use the same one twice: `events-US.csv` is
 * millions, `time-series-US.csv` is billions, and `time-series-CA.csv` is
 * millions again, as a binned range rather than a point estimate. Reading the
 * declared unit out of the file, rather than assuming one per endpoint, is what
 * keeps a figure from landing three orders of magnitude wrong while still
 * looking entirely plausible.
 *
 * @module services/billion-dollar-disasters/billion-dollar-disasters-service
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import {
  McpError,
  notFound,
  serializationError,
  serviceUnavailable,
} from '@cyanheads/mcp-ts-core/errors';
import { fetchWithTimeout, requestContextService, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { CsvStreamReader } from '@/services/csv/csv-stream-reader.js';
import { explainUpstreamFailure, isHtmlPage } from '@/services/upstream-failure.js';
import {
  ALL_DISASTERS,
  type BillionDollarDisaster,
  type CostConfidenceBounds,
  DISASTER_TYPES,
  type DisasterEventsResult,
  type DisasterQuery,
  type DisasterSummaryResult,
  type DisasterTypeTally,
  type DisasterYearSummary,
} from './types.js';

const BASE_URL = 'https://www.ncei.noaa.gov/access/billions/';

/** Both exports are under 40 KB and served as plain `text/csv`. */
const REQUEST_TIMEOUT_MS = 20_000;

/**
 * How long a downloaded export stays usable.
 *
 * The product is retired at 1980–2024. Expiry permits re-reading the archived
 * exports without promising new years or current-price CPI rebasing.
 */
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Exports held at once.
 *
 * A file is a few hundred parsed rows, so the bound is about not accumulating
 * one entry per US state and territory over a long-lived process, not about
 * bytes. Eight covers the national pair plus a handful of states.
 */
const MAX_CACHED_FILES = 8;

/** The cost units NCEI declares, and what each is worth in dollars. */
const COST_UNIT_MULTIPLIERS = new Map([
  ['millions', 1_000_000],
  ['billions', 1_000_000_000],
]);

const EVENT_COLUMNS = [
  'Name',
  'Disaster',
  'Begin Date',
  'End Date',
  'CPI-Adjusted Cost',
  'Unadjusted Cost',
  'Deaths',
];

const SUMMARY_TYPES = [...DISASTER_TYPES, ALL_DISASTERS] as const;

const CONFIDENCE_BOUND_COLUMNS = [
  ['lower75', 'Lower 75'],
  ['upper75', 'Upper 75'],
  ['lower90', 'Lower 90'],
  ['upper90', 'Upper 90'],
  ['lower95', 'Lower 95'],
  ['upper95', 'Upper 95'],
] as const;

/**
 * The unit sentence NCEI puts in each file's preamble.
 *
 * Both wordings occur: `events-*.csv` says "Cost values are in millions of
 * dollars", the per-state `time-series-*.csv` says "Cost ranges are in millions
 * of dollars". Only the unit itself is captured; an unrecognized one is a
 * malformed export rather than a value to guess at.
 */
const DECLARED_UNIT_PATTERN =
  /\b(?:cost\s+\w+\s+are|values?\s+are|costs?\s+are)\s+in\s+(\w+)\s+of\s+dollars/i;

/** The export's compact date form, e.g. `20240924`. */
const COMPACT_DATE_PATTERN = /^(\d{4})(\d{2})(\d{2})$/;

/** A four-digit calendar year cell, e.g. `1980` or `2024`. */
const YEAR_PATTERN = /^[1-9]\d{3}$/;

/** A non-negative integer cell, e.g. `0`, `219`, `27`. */
const NON_NEGATIVE_INTEGER_PATTERN = /^\d+$/;

/** A non-negative decimal cell, e.g. `0`, `0.0`, `2756.4`. */
const NON_NEGATIVE_NUMBER_PATTERN = /^\d+(?:\.\d+)?$/;

/** A per-state binned cost, e.g. `2000-5000`. Applied to trimmed input. */
const COST_RANGE_PATTERN = /^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/;

type ParsedEventRow = {
  disaster: BillionDollarDisaster;
  beginYear: number;
  endYear: number;
};

type ParsedExportBase = {
  sourceFile: string;
  /** The unit word NCEI declared, e.g. `millions`. */
  declaredUnit: string;
  firstYear?: number;
  lastYear?: number;
};

type ParsedEventsExport = ParsedExportBase & {
  kind: 'events';
  rows: ParsedEventRow[];
  disasterTypesInFile: string[];
};

type ParsedSummaryExport = ParsedExportBase & {
  kind: 'time-series';
  rows: DisasterYearSummary[];
};

type ParsedExport = ParsedEventsExport | ParsedSummaryExport;

type CachedExport = { parsed: ParsedExport; fetchedAtMs: number };

/** True when a fetch came back 404 — NCEI publishes no export under that name. */
function isMissingUpstreamFile(error: unknown): boolean {
  return error instanceof McpError && error.data?.status === 404;
}

/** Throw a `malformed_export` serialization error for an invalid CSV cell. */
function malformedCell(sourceFile: string, column: string): never {
  throw serializationError(
    `Billion-dollar disasters export ${sourceFile} contains an invalid ${column} value.`,
    { reason: 'malformed_export', sourceFile, column },
  );
}

/** Parse a four-digit calendar year cell strictly, throwing `malformed_export` otherwise. */
function parseYearCell(sourceFile: string, value: string): number {
  const trimmed = value.trim();
  if (!YEAR_PATTERN.test(trimmed)) malformedCell(sourceFile, 'Year');
  return Number(trimmed);
}

/** Parse a non-negative integer cell strictly, throwing `malformed_export` otherwise. */
function parseIntegerCell(sourceFile: string, column: string, value: string): number {
  const trimmed = value.trim();
  if (!NON_NEGATIVE_INTEGER_PATTERN.test(trimmed)) malformedCell(sourceFile, column);
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) malformedCell(sourceFile, column);
  return parsed;
}

/**
 * Scale one cost cell from the unit its file declares to whole dollars.
 *
 * The single conversion site in the module. Rounding is safe rather than
 * lossy: NCEI writes at most one decimal place, so the smallest step is
 * 100,000 dollars in a millions file and 100,000,000 in a billions one, and
 * the rounding only removes binary-float dust.
 */
function toUsd(sourceFile: string, costMultiplier: number, column: string, value: string): number {
  const trimmed = value.trim();
  if (!NON_NEGATIVE_NUMBER_PATTERN.test(trimmed)) malformedCell(sourceFile, column);
  const parsed = Number(trimmed);
  const scaled = Math.round(parsed * costMultiplier);
  if (!Number.isFinite(parsed) || !Number.isFinite(scaled)) malformedCell(sourceFile, column);
  return scaled;
}

/** Parse a per-state `<low>-<high>` cost bin strictly, rejecting inverted or malformed cells. */
function parseCostRangeCell(
  sourceFile: string,
  costMultiplier: number,
  column: string,
  value: string,
): { low: number; high: number } {
  const matched = COST_RANGE_PATTERN.exec(value.trim());
  const lowRaw = matched?.[1];
  const highRaw = matched?.[2];
  if (lowRaw === undefined || highRaw === undefined || Number(lowRaw) > Number(highRaw)) {
    malformedCell(sourceFile, column);
  }
  return {
    low: toUsd(sourceFile, costMultiplier, column, lowRaw),
    high: toUsd(sourceFile, costMultiplier, column, highRaw),
  };
}

/**
 * Rewrite the export's `YYYYMMDD` to an ISO calendar date.
 *
 * Lossless and unambiguous, unlike the Storm Events export's `30-APR-24` form,
 * so the conversion happens here rather than handing the caller a shape they
 * have to parse themselves.
 */
function toIsoDate(value: string): string {
  const matched = COMPACT_DATE_PATTERN.exec(value.trim());
  if (!matched) return value.trim();
  const [, year, month, day] = matched;
  return `${year}-${month}-${day}`;
}

export class BillionDollarDisastersService {
  private readonly baseUrl: string;
  /** Insertion-ordered so the least recently used export is the eviction candidate. */
  private readonly exports = new Map<string, CachedExport>();

  constructor(baseUrl = BASE_URL) {
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  }

  /** Individual disasters, filtered and paged. */
  async searchEvents(query: DisasterQuery, ctx: Context): Promise<DisasterEventsResult> {
    const parsed = await this.loadExport('events', query.state, ctx);

    const disasters: BillionDollarDisaster[] = [];
    let totalCount = 0;

    for (const row of parsed.rows) {
      if (query.disasterType !== undefined && row.disaster.disasterType !== query.disasterType) {
        continue;
      }
      // Overlap, not begin-year: four disasters in the corpus run across a New
      // Year, and a range that covers either end of one should return it.
      if (query.startYear !== undefined && row.endYear < query.startYear) continue;
      if (query.endYear !== undefined && row.beginYear > query.endYear) continue;
      if (
        query.minCostInUsd !== undefined &&
        row.disaster.cpiAdjustedCostInUsd < query.minCostInUsd
      ) {
        continue;
      }

      totalCount++;
      if (totalCount > query.offset && disasters.length < query.limit) {
        disasters.push({ ...row.disaster });
      }
    }

    ctx.log.debug('Billion-dollar disasters scan complete', {
      sourceFile: parsed.sourceFile,
      declaredUnit: parsed.declaredUnit,
      totalCount,
      returned: disasters.length,
    });

    return {
      ...describeSource(parsed),
      disasters,
      totalCount,
      disasterTypesInFile: [...parsed.disasterTypesInFile],
    };
  }

  /** Per-year counts and costs by disaster class, filtered and paged. */
  async searchSummaries(query: DisasterQuery, ctx: Context): Promise<DisasterSummaryResult> {
    const parsed = await this.loadExport('time-series', query.state, ctx);

    const summaries: DisasterYearSummary[] = [];
    let totalCount = 0;

    for (const row of parsed.rows) {
      if (query.startYear !== undefined && row.year < query.startYear) continue;
      if (query.endYear !== undefined && row.year > query.endYear) continue;

      const tallies =
        query.disasterType === undefined
          ? row.byDisasterType
          : row.byDisasterType.filter((tally) => tally.disasterType === query.disasterType);
      if (tallies.length === 0) continue;

      if (query.minCostInUsd !== undefined && !reachesCost(tallies, query, query.minCostInUsd)) {
        continue;
      }

      totalCount++;
      if (totalCount > query.offset && summaries.length < query.limit) {
        summaries.push({
          year: row.year,
          byDisasterType: tallies.map((tally) => ({
            ...tally,
            ...(tally.confidenceBoundsInUsd && {
              confidenceBoundsInUsd: { ...tally.confidenceBoundsInUsd },
            }),
            ...(tally.costRangeInUsd && { costRangeInUsd: { ...tally.costRangeInUsd } }),
          })),
        });
      }
    }

    ctx.log.debug('Billion-dollar summary scan complete', {
      sourceFile: parsed.sourceFile,
      declaredUnit: parsed.declaredUnit,
      totalCount,
      returned: summaries.length,
    });

    return { ...describeSource(parsed), summaries, totalCount };
  }

  /** Fetch, parse, and cache one export, evicting the least recently used. */
  private async loadExport(
    kind: 'events',
    state: string | undefined,
    ctx: Context,
  ): Promise<ParsedEventsExport>;
  private async loadExport(
    kind: 'time-series',
    state: string | undefined,
    ctx: Context,
  ): Promise<ParsedSummaryExport>;
  private async loadExport(
    kind: 'events' | 'time-series',
    state: string | undefined,
    ctx: Context,
  ): Promise<ParsedExport> {
    const file = exportName(kind, state);
    const cached = this.exports.get(file);
    if (cached && Date.now() - cached.fetchedAtMs < CACHE_TTL_MS) {
      this.exports.delete(file);
      this.exports.set(file, cached);
      return cached.parsed;
    }

    const url = `${this.baseUrl}${file}`;
    const retryCtx = requestContextService.createRequestContext({
      operation: 'billionDollarDisasters.download',
      parentContext: ctx,
    });

    let text: string;
    try {
      text = await withRetry(
        async ({ signal, remainingMs }) => {
          ctx.log.debug('Downloading billion-dollar disasters export', { file });
          const response = await fetchWithTimeout(
            url,
            Math.min(REQUEST_TIMEOUT_MS, remainingMs),
            retryCtx,
            {
              signal,
              expectedStatuses: [404],
            },
          );
          return response.text();
        },
        {
          operation: 'billionDollarDisasters.download',
          context: retryCtx,
          baseDelayMs: 1000,
          deadlineMs: 45_000,
          signal: ctx.signal,
        },
      );
    } catch (error) {
      // NCEI answers an unpublished scope with a 404 HTML page. The state code
      // is the only thing the caller can change, so it is named rather than the
      // internal URL.
      if (!isMissingUpstreamFile(error))
        throw explainUpstreamFailure(error, 'NCEI billion-dollar disasters export download');
      if (file.endsWith('-US.csv')) {
        throw serviceUnavailable(
          `NCEI is not publishing the national billion-dollar disasters export "${file}" right now.`,
          { sourceFile: file, status: 404 },
          { cause: error },
        );
      }
      throw notFound(
        `NCEI publishes no billion-dollar disasters export for state "${state}". Not every two-letter code has one — American Samoa (AS) and the Northern Mariana Islands (MP) have no export, while the 50 states, DC, PR, VI, and GU do.`,
        { reason: 'unknown_state', sourceFile: file },
        { cause: error },
      );
    }

    if (isHtmlPage(text)) {
      throw serviceUnavailable(
        `NCEI returned an HTML page instead of the billion-dollar disasters export "${file}".`,
        { sourceFile: file },
      );
    }
    const parsed = parseExport(kind, file, text);
    this.exports.delete(file);
    this.exports.set(file, { parsed, fetchedAtMs: Date.now() });
    while (this.exports.size > MAX_CACHED_FILES) {
      const oldest = this.exports.keys().next().value;
      if (oldest === undefined) break;
      this.exports.delete(oldest);
    }
    return parsed;
  }
}

/** The export filename for a scope — national when no state code is given. */
function exportName(kind: 'events' | 'time-series', state: string | undefined): string {
  return `${kind}-${state === undefined ? 'US' : state.trim().toUpperCase()}.csv`;
}

/**
 * Split an export into its declared unit, its header, and its rows.
 *
 * Both files open with lines that are not data and not the header — a title and
 * a unit note on `events-*.csv`, two `#` comments and a blank line on
 * `time-series-*.csv`. Feeding row 1 to a CSV reader as the header silently
 * mis-keys every column, so the header is found by name and everything above it
 * is read only for the unit.
 */
function parseExport(
  kind: 'events' | 'time-series',
  sourceFile: string,
  text: string,
): ParsedExport {
  const reader = new CsvStreamReader();
  const records = [...reader.push(text), ...reader.end()];

  const headerIndex = records.findIndex(
    (record) => record[0]?.trim() === 'Name' || record[0]?.trim() === 'State',
  );
  const headerRow = records[headerIndex];
  if (!headerRow) {
    throw serializationError(
      `Billion-dollar disasters export ${sourceFile} has no recognizable header row — the export changed shape.`,
      { reason: 'malformed_export', sourceFile },
    );
  }

  const preamble = records
    .slice(0, headerIndex)
    .map((record) => record.join(','))
    .join('\n');
  const declaredUnit = DECLARED_UNIT_PATTERN.exec(preamble)?.[1]?.toLowerCase();
  const costMultiplier = declaredUnit ? COST_UNIT_MULTIPLIERS.get(declaredUnit) : undefined;
  if (!declaredUnit || costMultiplier === undefined) {
    throw serializationError(
      `Billion-dollar disasters export ${sourceFile} does not declare a cost unit this server recognizes. NCEI states the unit in the file's own preamble, and it differs between the per-event and per-year exports, so no default can be assumed.`,
      { reason: 'malformed_export', sourceFile, declaredUnit },
    );
  }

  const header = headerRow.map((name) => name.trim());
  const events = kind === 'events';
  const column = new Map(header.map((name, index) => [name, index]));
  const required = events ? EVENT_COLUMNS : ['State', 'Year'];
  const missing = required.filter((name) => !column.has(name));
  if (missing.length > 0) {
    throw serializationError(
      `Billion-dollar disasters export ${sourceFile} is missing expected columns: ${missing.join(', ')}.`,
      { reason: 'malformed_export', sourceFile, missing },
    );
  }
  const rawRows = records
    .slice(headerIndex + 1)
    .filter((record) => record.length > 1 || record[0]?.trim());
  /** The CSV reader treats a quoted empty field as a blank line, so check the raw tail too. */
  const emptyDcArchive =
    sourceFile === 'events-DC.csv' &&
    header.length === EVENT_COLUMNS.length &&
    text.trimEnd().endsWith(EVENT_COLUMNS.join(','));
  if (rawRows.length === 0 && !emptyDcArchive) {
    throw serializationError(
      `Billion-dollar disasters export ${sourceFile} carried a header but no rows.`,
      { reason: 'malformed_export', sourceFile },
    );
  }

  if (events) {
    const rows: ParsedEventRow[] = [];
    const years: number[] = [];
    const disasterTypes = new Set<string>();
    for (const row of rawRows) {
      if (row.length !== header.length) {
        throw serializationError(
          `Billion-dollar disasters export ${sourceFile} contains an incomplete or undated row.`,
          { reason: 'malformed_export', sourceFile },
        );
      }
      const cell = (name: string) => row[column.get(name) ?? -1] ?? '';
      const rawBegin = cell('Begin Date').trim();
      const rawEnd = cell('End Date').trim();
      if (!COMPACT_DATE_PATTERN.test(rawBegin) || !COMPACT_DATE_PATTERN.test(rawEnd)) {
        throw serializationError(
          `Billion-dollar disasters export ${sourceFile} contains an incomplete or undated row.`,
          { reason: 'malformed_export', sourceFile },
        );
      }
      const beginDate = toIsoDate(rawBegin);
      const endDate = toIsoDate(rawEnd);
      const beginYear = Number(beginDate.slice(0, 4));
      const endYear = Number(endDate.slice(0, 4));
      const disasterType = cell('Disaster').trim();
      const cpiAdjustedCostInUsd = toUsd(
        sourceFile,
        costMultiplier,
        'CPI-Adjusted Cost',
        cell('CPI-Adjusted Cost'),
      );
      const unadjustedCostInUsd = toUsd(
        sourceFile,
        costMultiplier,
        'Unadjusted Cost',
        cell('Unadjusted Cost'),
      );
      const deaths = parseIntegerCell(sourceFile, 'Deaths', cell('Deaths'));

      if (disasterType) disasterTypes.add(disasterType);
      // Both ends, because the year filter matches on overlap. A span read
      // from begin years alone reports the file as ending before a row the
      // same response returned.
      years.push(beginYear, endYear);
      rows.push({
        beginYear,
        endYear,
        disaster: {
          name: cell('Name').trim(),
          disasterType,
          beginDate,
          endDate,
          cpiAdjustedCostInUsd,
          unadjustedCostInUsd,
          deaths,
        },
      });
    }
    return {
      kind: 'events',
      sourceFile,
      declaredUnit,
      rows,
      ...(years.length > 0 && { firstYear: Math.min(...years), lastYear: Math.max(...years) }),
      disasterTypesInFile: [...disasterTypes].sort(),
    };
  }

  const rows: DisasterYearSummary[] = [];
  const years: number[] = [];
  for (const row of rawRows) {
    if (row.length !== header.length) {
      throw serializationError(
        `Billion-dollar disasters export ${sourceFile} contains an incomplete or undated row.`,
        { reason: 'malformed_export', sourceFile },
      );
    }
    const cell = (name: string) => row[column.get(name) ?? -1] ?? '';
    const year = parseYearCell(sourceFile, cell('Year'));
    years.push(year);

    const byDisasterType: DisasterTypeTally[] = [];
    for (const type of SUMMARY_TYPES) {
      const tally = parseSummaryTally(sourceFile, costMultiplier, column, cell, type);
      if (tally) byDisasterType.push(tally);
    }
    rows.push({ year, byDisasterType });
  }
  return {
    kind: 'time-series',
    sourceFile,
    declaredUnit,
    rows,
    ...(years.length > 0 && { firstYear: Math.min(...years), lastYear: Math.max(...years) }),
  };
}

/** Parse and validate every column present for one disaster class in a per-year row. */
function parseSummaryTally(
  sourceFile: string,
  costMultiplier: number,
  column: Map<string, number>,
  cell: (name: string) => string,
  type: string,
): DisasterTypeTally | undefined {
  const countCol = `${type} Count`;
  const costCol = `${type} Cost`;
  const rangeCol = `${type} Cost Range`;

  const eventCount = column.has(countCol)
    ? parseIntegerCell(sourceFile, countCol, cell(countCol))
    : undefined;
  const costInUsd = column.has(costCol)
    ? toUsd(sourceFile, costMultiplier, costCol, cell(costCol))
    : undefined;
  const confidenceBoundsInUsd = parseConfidenceBounds(
    sourceFile,
    costMultiplier,
    column,
    cell,
    type,
  );
  const costRangeInUsd = column.has(rangeCol)
    ? parseCostRangeCell(sourceFile, costMultiplier, rangeCol, cell(rangeCol))
    : undefined;

  if (eventCount === undefined) return undefined;

  const tally: DisasterTypeTally = { disasterType: type, eventCount };
  // The national export publishes a point estimate with confidence bands; the
  // per-state exports publish a binned range and no point estimate at all.
  // Which one a file carries is read off its header, not off the scope.
  if (costInUsd !== undefined) {
    tally.costInUsd = costInUsd;
    if (confidenceBoundsInUsd) tally.confidenceBoundsInUsd = confidenceBoundsInUsd;
  }
  if (costRangeInUsd !== undefined) tally.costRangeInUsd = costRangeInUsd;
  return tally;
}

/**
 * Parse and validate every confidence-bound column present for one class,
 * returning the full 6-bound band when the export publishes all six.
 */
function parseConfidenceBounds(
  sourceFile: string,
  costMultiplier: number,
  column: Map<string, number>,
  cell: (name: string) => string,
  type: string,
): CostConfidenceBounds | undefined {
  const parsed: Partial<CostConfidenceBounds> = {};
  let count = 0;
  for (const [key, suffix] of CONFIDENCE_BOUND_COLUMNS) {
    const col = `${type} ${suffix}`;
    if (!column.has(col)) continue;
    parsed[key] = toUsd(sourceFile, costMultiplier, col, cell(col));
    count++;
  }
  if (count !== CONFIDENCE_BOUND_COLUMNS.length) return undefined;
  return parsed as CostConfidenceBounds;
}

/** What every read reports about the file it came from, including its real year span. */
function describeSource(parsed: ParsedExport) {
  const source = {
    sourceFile: parsed.sourceFile,
    declaredCostUnit: `${parsed.declaredUnit} of dollars`,
  };
  return parsed.firstYear !== undefined && parsed.lastYear !== undefined
    ? { ...source, firstYear: parsed.firstYear, lastYear: parsed.lastYear }
    : source;
}

/**
 * Whether a year's reported cost reaches the caller's floor.
 *
 * Compared against the tally the caller asked about — the named disaster class
 * when one was given, the year's `All Disasters` total otherwise. A per-state
 * export carries only a bin, so its upper end is what has to clear the floor: a
 * year whose bin spans the threshold could be above it, and dropping it would
 * hide a real match behind NCEI's own rounding.
 */
function reachesCost(
  tallies: DisasterTypeTally[],
  query: DisasterQuery,
  minCostInUsd: number,
): boolean {
  const target =
    query.disasterType === undefined
      ? tallies.find((tally) => tally.disasterType === ALL_DISASTERS)
      : tallies.find((tally) => tally.disasterType === query.disasterType);
  if (!target) return false;
  const cost = target.costInUsd ?? target.costRangeInUsd?.high;
  return cost !== undefined && cost >= minCostInUsd;
}

// --- Init/accessor pattern ---

let _service: BillionDollarDisastersService | undefined;

export function initBillionDollarDisastersService(): void {
  _service = new BillionDollarDisastersService();
}

export function getBillionDollarDisastersService(): BillionDollarDisastersService {
  if (!_service) {
    throw new Error(
      'BillionDollarDisastersService not initialized — call initBillionDollarDisastersService() in setup()',
    );
  }
  return _service;
}
