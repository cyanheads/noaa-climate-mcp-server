/**
 * @fileoverview Page single-station LCDv2 hourly observations and optionally
 * stage the complete series into DuckDB.
 * @module mcp-server/tools/definitions/noaa-climate-get-hourly-observations
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema, type ColumnSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { getCanvas } from '@/services/canvas-accessor.js';
import {
  DEFAULT_HOURLY_DATATYPES,
  HOURLY_DATE_PATTERN,
  HourlyDatatype,
  type HourlyObservationRow,
  hourlyEndBound,
  hourlyObservations,
  hourlyStartBound,
  isNumericHourlyDatatype,
  isRealHourlyCalendarDate,
  LCDV2_DOI,
} from '@/services/hourly-observations.js';
import { formatDataframe, stageSeriesToCanvas } from './shared/dataframe.js';
import { upstreamOutageReason } from './shared/upstream-availability.js';
import {
  applyPageLimit,
  ghcnStationIdFilter,
  normalizeGhcnStationId,
  pageLimitSchema,
} from './shared/validation.js';

const TOOL_NAME = 'noaa_climate_get_hourly_observations';
const MAX_LIMIT = 1000;

const HOURLY_DATE_FORMAT_MESSAGE =
  'Date must be YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS in station local standard time (no timezone suffix or offset).';
const HOURLY_CALENDAR_MESSAGE = 'Date is not a real calendar date.';

function hourlyDateFilter(description: string) {
  return z
    .string()
    .regex(HOURLY_DATE_PATTERN, { error: HOURLY_DATE_FORMAT_MESSAGE, abort: true })
    .refine(isRealHourlyCalendarDate, HOURLY_CALENDAR_MESSAGE)
    .describe(description);
}

const hourlyCell = z
  .object({
    value: z
      .number()
      .optional()
      .describe(
        'Parsed numeric measurement in unitLabels[field]. Omitted for T, *, VRB, or unrecognized text.',
      ),
    raw: z
      .string()
      .optional()
      .describe(
        'Original NCEI cell text when decorated or non-numeric (for example T, *, VRB, 0.50V, 12.3s).',
      ),
    trace: z
      .literal(true)
      .optional()
      .describe('True when NCEI reported trace precipitation (T); value is omitted.'),
    erroneous: z
      .literal(true)
      .optional()
      .describe('True when NCEI flagged the measurement as erroneous (*); value is omitted.'),
    suspect: z
      .literal(true)
      .optional()
      .describe('True when NCEI marked the value suspect with a trailing s suffix.'),
    variable: z
      .literal(true)
      .optional()
      .describe(
        'True when NCEI reported variable wind direction (VRB) or variable visibility (trailing V).',
      ),
  })
  .optional();

const observation = z.object({
  date: z
    .string()
    .describe('Observation timestamp in station local standard time (YYYY-MM-DDTHH:MM:SS).'),
  reportType: z
    .string()
    .optional()
    .describe('NCEI report type code (for example FM-15 METAR, FM-16 SPECI, FM-12 synoptic, SAO).'),
  HourlyDryBulbTemperature: hourlyCell.describe('Dry-bulb air temperature.'),
  HourlyDewPointTemperature: hourlyCell.describe('Dew-point temperature.'),
  HourlyRelativeHumidity: hourlyCell.describe('Relative humidity.'),
  HourlyWindSpeed: hourlyCell.describe('Sustained wind speed.'),
  HourlyWindGustSpeed: hourlyCell.describe('Wind gust speed.'),
  HourlyWindDirection: hourlyCell.describe('Wind direction from true north, or VRB when variable.'),
  HourlyVisibility: hourlyCell.describe('Horizontal visibility (trailing V denotes variable).'),
  HourlyPrecipitation: hourlyCell.describe('Hourly precipitation amount, or T for trace.'),
  HourlyWetBulbTemperature: hourlyCell.describe('Wet-bulb temperature.'),
  HourlyStationPressure: hourlyCell.describe('Atmospheric pressure at station elevation.'),
  HourlySeaLevelPressure: hourlyCell.describe('Sea-level pressure.'),
  HourlyAltimeterSetting: hourlyCell.describe('Altimeter pressure setting.'),
  HourlyPressureChange: hourlyCell.describe('Three-hour barometric pressure change.'),
  HourlyPressureTendency: hourlyCell.describe(
    'Three-hour pressure tendency code (WMO 0–8; 9 indicates missing/undetermined on FM-12 rows).',
  ),
  HourlySkyConditions: z
    .string()
    .optional()
    .describe(
      'Raw sky cover layers with cloud base height in 100 m (metric) or 100 ft (standard).',
    ),
  HourlyPresentWeatherType: z
    .string()
    .optional()
    .describe('Raw pipe-delimited present weather codes preserved verbatim.'),
  REM: z
    .string()
    .optional()
    .describe('Raw METAR, SPECI, or synoptic remarks text preserved verbatim.'),
});

/** Stream flat SQL rows for DuckDB staging without allocating a full intermediate array. */
function* toSqlRows(
  stationId: string,
  records: readonly HourlyObservationRow[],
  datatypeId: readonly HourlyDatatype[],
): Generator<Record<string, string | number | null>> {
  for (const row of records) {
    const sqlRow: Record<string, string | number | null> = {
      stationId,
      date: row.date,
      reportType: row.reportType ?? null,
    };
    for (const code of datatypeId) {
      if (isNumericHourlyDatatype(code)) {
        sqlRow[code] = row.cells[code]?.value ?? null;
        sqlRow[`${code}_RAW`] = row.rawCells[code] ?? null;
      } else {
        sqlRow[code] = row.text[code] ?? null;
      }
    }
    yield sqlRow;
  }
}

/** Keyless single-station sub-daily weather observations from NCEI LCDv2. */
export const noaaClimateGetHourlyObservations = tool(TOOL_NAME, {
  title: 'Get NOAA Hourly Observations',
  description:
    'Read sub-daily (hourly METAR FM-15, special FM-16, synoptic FM-12, historical SAO) weather observations at one station from NCEI Local Climatological Data Version 2 (doi:10.25921/96dw-mb77) without a token. Covers ~24,000 global stations (USW, USC, and international 11-character IDs) with a typical 2–3 week publication lag. Timestamps are station local standard time year-round (no daylight saving shift; duplicate timestamps can occur at DST transitions) and SOD/SOM summaries are dropped. Defaults to 8 core elements (dry bulb temperature, dew point, relative humidity, wind speed, wind gust, wind direction, visibility, precipitation) in metric units; pass datatypeId from the 17 verified LCDv2 elements to add wet-bulb, pressures, sky conditions, present weather, or raw REM. For busy airport stations, prefer 1–3 year windows or fewer datatypeId fields to keep upstream responses fast and compact. Special codes T (trace), * (erroneous), and VRB (variable) omit value rather than coercing to 0; inspect suspect and erroneous flags before aggregating. When DuckDB is enabled, offset is 0, and totalCount exceeds limit, the full series stages into hourly_observations (TIMESTAMP date in local standard time, DOUBLE numeric columns plus VARCHAR <Field>_RAW) under canvas_id for noaa_climate_dataframe_query or noaa_climate_dataframe_describe; if staging is unavailable, the page still returns with a notice to continue paging with nextOffset.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  inputAliases: {
    station: 'stationId',
    dataTypes: 'datatypeId',
    datatype: 'datatypeId',
  },
  input: z.object({
    stationId: ghcnStationIdFilter(
      'One 11-character station ID from noaa_climate_find_stations (for example USW00024233 or JAI0000RJTT).',
    ),
    startDate: hourlyDateFilter(
      'First local standard time date or timestamp, inclusive (YYYY-MM-DD anchored at T00:00:00, or YYYY-MM-DDTHH:MM:SS; no timezone suffix).',
    ),
    endDate: hourlyDateFilter(
      'Last local standard time date or timestamp, inclusive (YYYY-MM-DD anchored at T23:59:59, or YYYY-MM-DDTHH:MM:SS; no timezone suffix).',
    ),
    datatypeId: z
      .array(HourlyDatatype)
      .min(1)
      .optional()
      .describe(
        'Verified LCDv2 hourly element codes (repeated codes count once). Omit for the 8 core elements; opt-in elements add HourlyWetBulbTemperature, HourlyStationPressure, HourlySeaLevelPressure, HourlyAltimeterSetting, HourlyPressureChange, HourlyPressureTendency, HourlySkyConditions, HourlyPresentWeatherType, and REM.',
      ),
    units: z
      .enum(['metric', 'standard'])
      .default('metric')
      .describe(
        'Unit system sent to NCEI: metric (°C, m/s, km, mm, hPa, 100 m cloud base; default) or standard (°F, mph, mi, in, inHg, 100 ft cloud base).',
      ),
    limit: pageLimitSchema(MAX_LIMIT)
      .default(25)
      .describe(
        'Observations per page, default 25. Above 1000 clamped with a notice unless NOAA_CLAMP_LIMITS=false.',
      ),
    offset: z
      .number()
      .int()
      .nonnegative()
      .default(0)
      .describe('Zero-based observation offset. Defaults to 0.'),
  }),
  output: z.object({
    stationId: z.string().describe('Bare 11-character station ID sent to NCEI.'),
    timeScale: z
      .literal('local_standard_time')
      .describe(
        'Station local standard time year-round (no daylight saving shift; applies to results[].date and SQL date TIMESTAMP).',
      ),
    doi: z
      .literal(LCDV2_DOI)
      .describe('Official NCEI Local Climatological Data Version 2 dataset citation.'),
    units: z.enum(['metric', 'standard']).describe('Unit conversion applied by NCEI.'),
    unitLabels: z
      .record(z.string(), z.string())
      .describe(
        'Verified measurement units or code scales by requested datatype, also applicable to SQL columns. Omitted for coded/free-text fields without numeric units (HourlyPresentWeatherType, REM).',
      ),
    results: z
      .array(observation.describe('One sub-daily observation row.'))
      .describe('Observations in ascending local standard time order, excluding SOD and SOM rows.'),
    limit: z.number().describe('Applied page size in observations.'),
    offset: z.number().describe('Requested observation offset.'),
    hasMore: z.boolean().describe('True if more observations follow this page.'),
    nextOffset: z.number().optional().describe('Offset for the next page when available.'),
    canvas_id: CanvasIdSchema.optional().describe(
      'Private bearer token for the full series on this server, minted only at offset 0 when DuckDB is enabled and totalCount exceeds limit.',
    ),
    table: z
      .string()
      .optional()
      .describe(
        'SQL table (hourly_observations) containing every observation in the requested window; present with canvas_id.',
      ),
  }),
  enrichment: {
    totalCount: z
      .number()
      .describe('Observations in the complete series after dropping SOD and SOM summaries.'),
    notice: z
      .string()
      .optional()
      .describe(
        'Normalization, quality, empty-result coverage/lag, staging fallback, and paging guidance.',
      ),
    exhausted: z
      .boolean()
      .optional()
      .describe('Offset beyond the last observation of a nonempty series.'),
  },
  errors: [
    {
      reason: 'validation_error',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Date bounds are reversed or NCEI rejected a parameter.',
      recovery:
        'Check the 11-character station ID and supply startDate on or before endDate (local standard time, YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS).',
    },
    {
      reason: 'service_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'NCEI is unavailable or returned unexpected data.',
      retryable: true,
      recovery: 'Wait a moment and retry the hourly observations request.',
    },
    {
      reason: 'rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'NCEI throttled the request.',
      retryable: true,
      recovery: 'Pause and run fewer concurrent NCEI requests.',
    },
  ],
  async handler(input, ctx) {
    if (hourlyStartBound(input.startDate) > hourlyEndBound(input.endDate)) {
      throw ctx.fail('validation_error', 'startDate is after endDate.');
    }

    const { limit, notice } = applyPageLimit(input.limit, MAX_LIMIT, TOOL_NAME, ctx);
    const notices = notice ? [notice] : [];
    const { offset, units } = input;
    const stationId = normalizeGhcnStationId(input.stationId);
    if (stationId !== input.stationId) {
      notices.push(`Normalized station ID: ${JSON.stringify(input.stationId)} → ${stationId}.`);
    }
    const datatypeId = input.datatypeId
      ? [...new Set(input.datatypeId)]
      : [...DEFAULT_HOURLY_DATATYPES];

    let series: Awaited<ReturnType<typeof hourlyObservations>>;
    try {
      series = await hourlyObservations(
        {
          stationId,
          startDate: input.startDate,
          endDate: input.endDate,
          datatypeId,
          units,
        },
        ctx,
      );
    } catch (error) {
      if (error instanceof McpError) {
        const outage = upstreamOutageReason(error);
        if (outage === 'rate_limited') {
          const data =
            typeof error.data?.retryAfter === 'number'
              ? { retryAfter: error.data.retryAfter }
              : undefined;
          throw ctx.fail('rate_limited', error.message, data, { cause: error });
        }
        if (outage === 'service_unavailable') {
          throw ctx.fail(
            'service_unavailable',
            error.message,
            error.data?.retryable === false
              ? {
                  retryable: false,
                  recovery: {
                    hint:
                      error.data.status === undefined
                        ? 'The NCEI response was malformed. Narrow the date window or check station coverage with noaa_climate_find_stations.'
                        : 'Do not retry the same call unchanged. Check the station ID and date window, or try noaa_climate_get_daily_summaries for daily observations.',
                  },
                }
              : undefined,
            { cause: error },
          );
        }
        if (error.code === JsonRpcErrorCode.InvalidParams) {
          throw ctx.fail('validation_error', error.message, undefined, { cause: error });
        }
      }
      throw error;
    }

    const { records, unitLabels } = series;
    ctx.enrich.total(records.length);

    let suspectCount = 0;
    let erroneousCount = 0;
    const results = records.slice(offset, offset + limit).map((row) => {
      const result: z.infer<typeof observation> = {
        date: row.date,
        ...(row.reportType !== undefined && { reportType: row.reportType }),
      };
      for (const code of datatypeId) {
        if (isNumericHourlyDatatype(code)) {
          const cell = row.cells[code];
          if (!cell) continue;
          if (cell.suspect) suspectCount++;
          if (cell.erroneous) erroneousCount++;
          result[code] = cell;
        } else {
          const textValue = row.text[code];
          if (textValue !== undefined) result[code] = textValue;
        }
      }
      return result;
    });

    if (suspectCount > 0 && erroneousCount > 0) {
      notices.push(
        `${suspectCount} suspect and ${erroneousCount} erroneous observation cell(s) on this page. Suspect numeric values are retained and erroneous cells omit value; inspect flags and raw text before aggregating.`,
      );
    } else if (erroneousCount > 0) {
      notices.push(
        `${erroneousCount} erroneous observation cell(s) on this page. Erroneous cells omit value; inspect erroneous flags and raw text before aggregating.`,
      );
    } else if (suspectCount > 0) {
      notices.push(
        `${suspectCount} suspect observation cell(s) on this page. Suspect numeric values are retained; inspect suspect flags and raw text before aggregating.`,
      );
    }

    const nextOffset = offset + results.length;
    const hasMore = nextOffset < records.length;
    if (!records.length) {
      notices.push(
        `No hourly observations returned from LCDv2 (${LCDV2_DOI}). NCEI returns an empty response for stations outside LCDv2 coverage (~24,000 global stations), windows with no observations, recent dates within LCDv2 publication lag (typically 2–3 weeks), or a case-sensitive station ID mismatch. Check station coverage with noaa_climate_find_stations or try an earlier window.`,
      );
    } else if (!results.length) {
      ctx.enrich({ exhausted: true });
      notices.push(
        `Offset ${offset} is past the last observation (${records.length} total). Reset offset to 0.`,
      );
    }

    const page = {
      stationId,
      timeScale: 'local_standard_time' as const,
      doi: LCDV2_DOI,
      units: series.units,
      unitLabels,
      results,
      offset,
      limit,
      hasMore,
      ...(hasMore && { nextOffset }),
    };

    let stagedHandle: { canvas_id: string; table: string } | undefined;
    const canvas = getCanvas();
    if (canvas && offset === 0 && records.length > limit) {
      const schema: ColumnSchema[] = [
        { name: 'stationId', type: 'VARCHAR' },
        { name: 'date', type: 'TIMESTAMP' },
        { name: 'reportType', type: 'VARCHAR' },
      ];
      for (const code of datatypeId) {
        if (isNumericHourlyDatatype(code)) {
          schema.push({ name: code, type: 'DOUBLE' }, { name: `${code}_RAW`, type: 'VARCHAR' });
        } else {
          schema.push({ name: code, type: 'VARCHAR' });
        }
      }
      const staged = await stageSeriesToCanvas({
        canvas,
        ctx,
        label: 'hourly observations',
        nextOffset,
        schema,
        source: toSqlRows(stationId, records, datatypeId),
        tableName: 'hourly_observations',
      });
      stagedHandle = staged.handle;
      if (staged.notice) notices.push(staged.notice);
    }

    if (notices.length) ctx.enrich.notice(notices.join(' '));
    return stagedHandle ? { ...page, ...stagedHandle } : page;
  },
  format: formatDataframe,
});
