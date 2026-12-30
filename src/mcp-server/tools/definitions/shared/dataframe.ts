/**
 * @fileoverview Shared contracts for SQL access to staged NOAA data.
 * @module mcp-server/tools/definitions/shared/dataframe
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import {
  CanvasIdSchema,
  type ColumnSchema,
  type DataCanvas,
  spillover,
} from '@cyanheads/mcp-ts-core/canvas';
import { internalError, JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';

/** Preserve sparse rows and arbitrary SQL column names in a single JSON block. */
export function formatDataframe(result: unknown) {
  return [{ type: 'text' as const, text: `\`\`\`json\n${JSON.stringify(result)}\n\`\`\`` }];
}

/** Bearer token from a multi-page daily summaries or hourly observations result. */
export const canvasId = CanvasIdSchema.describe(
  'Private canvas_id from noaa_climate_get_daily_summaries or noaa_climate_get_hourly_observations on this server.',
);

/** An operator must enable DuckDB before this server can accept a token. */
export const disabled = {
  reason: 'canvas_disabled',
  code: JsonRpcErrorCode.ConfigurationError,
  when: 'This server has no DataCanvas provider.',
  recovery:
    'Use offset to page through daily summaries or hourly observations, or configure CANVAS_PROVIDER_TYPE=duckdb and restart the server.',
} as const;

/** Acquiring an expired or unknown token carries a restaging hint from the registry. */
export const missing = {
  reason: 'canvas_not_found',
  code: JsonRpcErrorCode.NotFound,
  thrownBy: 'service',
  when: 'The series expired or the ID is unknown on this server.',
  recovery:
    'Run noaa_climate_get_daily_summaries or noaa_climate_get_hourly_observations again to stage the series.',
} as const;

function isCancellation(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  if (error instanceof McpError && error.code === JsonRpcErrorCode.RequestCancelled) return true;
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
}

export interface StageSeriesOptions<T extends Record<string, unknown>> {
  canvas: DataCanvas;
  ctx: Context;
  label: string;
  nextOffset: number;
  schema: ColumnSchema[];
  source: Iterable<T>;
  tableName: string;
}

export interface StageSeriesResult {
  handle?: { canvas_id: string; table: string };
  notice?: string;
}

/**
 * Stage a full multi-page observation series into DuckDB. Drops any acquired
 * canvas on error, rethrows caller cancellations, and degrades non-abort
 * capacity or staging failures into a paging notice.
 */
export async function stageSeriesToCanvas<T extends Record<string, unknown>>({
  canvas,
  ctx,
  label,
  nextOffset,
  schema,
  source,
  tableName,
}: StageSeriesOptions<T>): Promise<StageSeriesResult> {
  let instance: Awaited<ReturnType<DataCanvas['acquire']>> | undefined;
  try {
    instance = await canvas.acquire(undefined, ctx, { signal: ctx.signal });
    // Force spill on the first row regardless of JSON size; callers gate paging externally.
    const staged = await spillover({
      canvas: instance,
      source,
      schema,
      tableName,
      previewChars: 1,
      signal: ctx.signal,
    });
    if (!staged.spilled) {
      throw internalError(
        `Failed to stage the full ${label} series. Retry with a smaller date range.`,
      );
    }
    return { handle: { canvas_id: instance.canvasId, table: staged.handle.tableName } };
  } catch (error) {
    if (instance) {
      try {
        await canvas.drop(instance.canvasId, ctx);
      } catch (dropError) {
        ctx.log.warning(`Failed to drop ${label} canvas after staging error.`, {
          canvasId: instance.canvasId,
          error: dropError instanceof Error ? dropError.message : String(dropError),
        });
      }
    }
    if (isCancellation(error, ctx.signal)) throw error;
    const reason = error instanceof McpError ? error.data?.reason : undefined;
    ctx.log.warning(`Skipped ${label} canvas staging; returning paged results.`, {
      ...(typeof reason === 'string' && { reason }),
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      notice:
        reason === 'canvas_capacity_exhausted'
          ? `Could not stage the full series for SQL because the active canvas cap is full. Returning this page only; continue paging with offset ${nextOffset}.`
          : `Could not stage the full series for SQL. Returning this page only; continue paging with offset ${nextOffset}.`,
    };
  }
}
