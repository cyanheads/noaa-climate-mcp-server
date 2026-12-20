/**
 * @fileoverview Page single-station daily summaries and optionally stage the complete series.
 * @module mcp-server/tools/definitions/noaa-climate-get-daily-summaries
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema, type ColumnSchema, spillover } from '@cyanheads/mcp-ts-core/canvas';
import { internalError, JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { getCanvas } from '@/services/canvas-accessor.js';
import { DailyDatatype, dailySummaries } from '@/services/daily-summaries.js';
import { formatDataframe } from './shared/dataframe.js';
import { ghcnFlags } from './shared/ghcn-flags.js';
import { upstreamOutageReason } from './shared/upstream-availability.js';
import {
  applyPageLimit,
  ghcnStationIdFilter,
  normalizeGhcnStationId,
  pageLimitSchema,
} from './shared/validation.js';

const observation = z
  .object({
    value: z.number().describe('Value in the unit listed for this datatype in unitLabels.'),
    attributes: z.string().optional().describe('Original comma-delimited GHCND attributes.'),
    flags: z
      .object({
        measurement: z.string().optional().describe('Measurement flag. T with zero means trace.'),
        quality: z
          .string()
          .optional()
          .describe('A nonblank quality flag indicates a failed check.'),
        source: z.string().optional().describe('Source code.'),
        observationTime: z
          .string()
          .optional()
          .describe('Local observation time as reported, including 2400 or a blank.'),
      })
      .optional()
      .describe('Decoded attribute slots, preserving explicit blanks.'),
  })
  .optional();
const day = z.object({
  date: z.string().describe('Station calendar date, YYYY-MM-DD.'),
  TMAX: observation.describe('Maximum temperature.'),
  TMIN: observation.describe('Minimum temperature.'),
  PRCP: observation.describe('Precipitation.'),
  SNOW: observation.describe('Snowfall.'),
  SNWD: observation.describe('Snow depth.'),
  AWND: observation.describe('Average wind speed.'),
});

const MAX_LIMIT = 1000;

function isCancellation(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  if (error instanceof McpError && error.code === JsonRpcErrorCode.RequestCancelled) return true;
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
}

/** Keyless, inclusive daily observations, one date per row. */
export const noaaClimateGetDailySummaries = tool('noaa_climate_get_daily_summaries', {
  title: 'Get NOAA Daily Summaries',
  description:
    'Read multi-year GHCN-Daily observations at one station without a token. Request TMAX, TMIN, PRCP, SNOW, SNWD or AWND. Dates ascend and absent measurements are omitted. Check flags.quality before aggregating. When DuckDB is enabled, offset is 0, and totalCount exceeds limit, the full series stages under canvas_id for noaa_climate_dataframe_query or noaa_climate_dataframe_describe; if staging is unavailable, the page still returns with a notice to continue paging with nextOffset.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  input: z.object({
    stationId: ghcnStationIdFilter('One station from noaa_climate_find_stations.'),
    startDate: z.iso.date().describe('First date, inclusive (YYYY-MM-DD).'),
    endDate: z.iso.date().describe('Last date, inclusive (YYYY-MM-DD).'),
    datatypeId: z
      .array(DailyDatatype.describe('Daily element code.'))
      .min(1)
      .describe('One or more GHCN-Daily element codes. Repeated codes count once.'),
    units: z
      .enum(['metric', 'standard'])
      .optional()
      .describe(
        'Metric (°C, mm, m/s) or US standard (°F, inches, mph). Omit for native GHCN scales.',
      ),
    limit: pageLimitSchema(MAX_LIMIT)
      .default(25)
      .describe(
        'Dates per page, default 25. Above 1000 clamped with a notice unless NOAA_CLAMP_LIMITS=false.',
      ),
    offset: z
      .number()
      .int()
      .nonnegative()
      .default(0)
      .describe('Zero-based date offset. Defaults to 0.'),
  }),
  output: z.object({
    stationId: z.string().describe('Bare GHCN-Daily station ID.'),
    units: z.enum(['native', 'metric', 'standard']).describe('Conversion applied by NCEI.'),
    unitLabels: z
      .record(z.string(), z.string())
      .describe('Measurement units by requested datatype, also applicable to SQL columns.'),
    results: z
      .array(day.describe('One day with available observations.'))
      .describe('Requested dates in ascending order.'),
    limit: z.number().describe('Applied page size in dates.'),
    offset: z.number().describe('Requested date offset.'),
    hasMore: z.boolean().describe('True if more dates follow this page.'),
    nextOffset: z.number().optional().describe('Offset for the next page when available.'),
    canvas_id: CanvasIdSchema.optional().describe(
      'Private bearer token for the full series on this server, minted only at offset 0 when DuckDB is enabled and totalCount exceeds limit.',
    ),
    table: z
      .string()
      .optional()
      .describe(
        'SQL table containing every date, including those outside this page; present with canvas_id.',
      ),
  }),
  enrichment: {
    totalCount: z.number().describe('Dates in the complete series.'),
    notice: z
      .string()
      .optional()
      .describe('Normalization, quality, staging fallback, and paging guidance.'),
    exhausted: z.boolean().optional().describe('Offset beyond the last date of a nonempty series.'),
  },
  errors: [
    {
      reason: 'validation_error',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Dates are reversed or NCEI rejected a parameter.',
      recovery: 'Check the station ID and supply startDate on or before endDate.',
    },
    {
      reason: 'service_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'NCEI is unavailable or returned unexpected data.',
      retryable: true,
      recovery: 'Wait a moment and retry the daily summaries request.',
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
    if (input.startDate > input.endDate)
      throw ctx.fail('validation_error', 'startDate is after endDate.');
    const { limit, notice } = applyPageLimit(
      input.limit,
      MAX_LIMIT,
      'noaa_climate_get_daily_summaries',
      ctx,
    );
    const notices = notice ? [notice] : [];
    const { offset } = input;
    const stationId = normalizeGhcnStationId(input.stationId);
    if (stationId !== input.stationId)
      notices.push(`Normalized station ID: ${JSON.stringify(input.stationId)} → ${stationId}.`);
    const datatypeId = [...new Set(input.datatypeId)];
    let series: Awaited<ReturnType<typeof dailySummaries>>;
    try {
      series = await dailySummaries({ ...input, stationId, datatypeId }, ctx);
    } catch (error) {
      if (error instanceof McpError) {
        const outage = upstreamOutageReason(error);
        if (outage)
          throw ctx.fail(
            outage,
            error.message,
            error.data?.retryable === false
              ? {
                  retryable: false,
                  recovery: {
                    hint:
                      error.data.status === undefined
                        ? 'The NCEI response was malformed. With a CDO token, try noaa_climate_fetch_data with datasetId GHCND for shorter intervals.'
                        : 'Do not retry the same call unchanged. With a CDO token, try noaa_climate_fetch_data with datasetId GHCND for shorter intervals.',
                  },
                }
              : undefined,
            { cause: error },
          );
        if (error.code === JsonRpcErrorCode.InvalidParams)
          throw ctx.fail('validation_error', error.message, undefined, { cause: error });
      }
      throw error;
    }
    const { records, units, unitLabels } = series;
    ctx.enrich.total(records.length);
    let failures = 0;
    const results = records.slice(offset, offset + limit).map((row) => {
      const result: z.infer<typeof day> = { date: row.date };
      for (const code of datatypeId) {
        const value = row[code];
        if (value === undefined) continue;
        const attributes = row[`${code}_ATTRIBUTES`];
        if (attributes === undefined) {
          result[code] = { value };
          continue;
        }
        const flags = ghcnFlags(attributes);
        if (flags.quality?.trim()) failures++;
        result[code] = { value, attributes, flags };
      }
      return result;
    });
    if (failures)
      notices.push(
        `${failures} observation(s) on this page failed a GHCND quality check. Values are retained. Inspect flags.quality before aggregation.`,
      );
    const nextOffset = offset + results.length;
    const hasMore = nextOffset < records.length;
    if (!records.length)
      notices.push(
        'No daily summaries returned. Check the case-sensitive station ID, dates and datatype coverage with noaa_climate_find_stations.',
      );
    else if (!results.length) {
      ctx.enrich({ exhausted: true });
      notices.push(`Offset ${offset} is past the last date. Reset offset to 0.`);
    }
    const page = {
      stationId,
      units,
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
        { name: 'date', type: 'DATE' },
      ];
      for (const code of datatypeId)
        schema.push(
          { name: code, type: 'DOUBLE' },
          { name: `${code}_ATTRIBUTES`, type: 'VARCHAR' },
        );
      let instance: Awaited<ReturnType<typeof canvas.acquire>> | undefined;
      try {
        instance = await canvas.acquire(undefined, ctx, { signal: ctx.signal });
        // The page is date-based. Force spill on the first row regardless of its JSON size.
        const staged = await spillover({
          canvas: instance,
          source: records,
          schema,
          tableName: 'daily_summaries',
          previewChars: 1,
          signal: ctx.signal,
        });
        if (!staged.spilled)
          throw internalError(
            'Failed to stage the full daily series. Retry with a smaller date range.',
          );
        stagedHandle = { canvas_id: instance.canvasId, table: staged.handle.tableName };
      } catch (error) {
        if (instance) {
          try {
            await canvas.drop(instance.canvasId, ctx);
          } catch (dropError) {
            ctx.log.warning('Failed to drop daily summaries canvas after staging error.', {
              canvasId: instance.canvasId,
              error: dropError instanceof Error ? dropError.message : String(dropError),
            });
          }
        }
        if (isCancellation(error, ctx.signal)) throw error;
        const reason = error instanceof McpError ? error.data?.reason : undefined;
        ctx.log.warning('Skipped daily summaries canvas staging; returning paged results.', {
          ...(typeof reason === 'string' && { reason }),
          error: error instanceof Error ? error.message : String(error),
        });
        notices.push(
          reason === 'canvas_capacity_exhausted'
            ? `Could not stage the full series for SQL because the active canvas cap is full. Returning this page only; continue paging with offset ${nextOffset}.`
            : `Could not stage the full series for SQL. Returning this page only; continue paging with offset ${nextOffset}.`,
        );
      }
    }
    if (notices.length) ctx.enrich.notice(notices.join(' '));
    return stagedHandle ? { ...page, ...stagedHandle } : page;
  },
  format: formatDataframe,
});
