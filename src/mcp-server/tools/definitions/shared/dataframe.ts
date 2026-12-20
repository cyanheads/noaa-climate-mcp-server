/**
 * @fileoverview Shared contracts for SQL access to staged NOAA data.
 * @module mcp-server/tools/definitions/shared/dataframe
 */
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';

/** Preserve sparse rows and arbitrary SQL column names in a single JSON block. */
export function formatDataframe(result: unknown) {
  return [{ type: 'text' as const, text: `\`\`\`json\n${JSON.stringify(result)}\n\`\`\`` }];
}

/** Bearer token from a multi-page daily summaries result. */
export const canvasId = CanvasIdSchema.describe(
  'Private canvas_id from noaa_climate_get_daily_summaries on this server.',
);

/** An operator must enable DuckDB before this server can accept a token. */
export const disabled = {
  reason: 'canvas_disabled',
  code: JsonRpcErrorCode.ConfigurationError,
  when: 'This server has no DataCanvas provider.',
  recovery:
    'Use offset to page through daily summaries or configure CANVAS_PROVIDER_TYPE=duckdb and restart the server.',
} as const;

/** Acquiring an expired or unknown token carries a restaging hint from the registry. */
export const missing = {
  reason: 'canvas_not_found',
  code: JsonRpcErrorCode.NotFound,
  thrownBy: 'service',
  when: 'The series expired or the ID is unknown on this server.',
  recovery: 'Run noaa_climate_get_daily_summaries again to stage the series.',
} as const;
