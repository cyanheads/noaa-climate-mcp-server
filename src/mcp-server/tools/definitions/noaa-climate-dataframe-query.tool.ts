/**
 * @fileoverview Read-only SQL against a staged NOAA observation series.
 * @module mcp-server/tools/definitions/noaa-climate-dataframe-query.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';

import { getCanvas } from '@/services/canvas-accessor.js';
import { canvasId, disabled, formatDataframe, missing } from './shared/dataframe.js';

/** Run one read-only SQL statement. */
export const noaaClimateDataframeQuery = tool('noaa_climate_dataframe_query', {
  title: 'Query NOAA Staged Data',
  description:
    'Run read-only DuckDB SQL on the full daily_summaries or hourly_observations table staged by noaa_climate_get_daily_summaries or noaa_climate_get_hourly_observations. Use noaa_climate_dataframe_describe for columns. If truncated, aggregate or page with ORDER BY, LIMIT and OFFSET.',
  annotations: { readOnlyHint: true, openWorldHint: false },
  input: z.object({
    canvas_id: canvasId,
    sql: z
      .string()
      .min(1)
      .describe(
        'Read-only SELECT, for example SELECT count(*) FROM daily_summaries or SELECT count(*) FROM hourly_observations.',
      ),
  }),
  output: z.object({
    columns: z.array(z.string().describe('Column name.')).describe('SQL projection order.'),
    rows: z
      .array(z.record(z.string(), z.unknown()).describe('One SQL row keyed by column.'))
      .describe('JSON-safe values. BIGINT and DECIMAL return strings.'),
    rowCount: z.number().describe('Number of rows returned.'),
    truncated: z
      .boolean()
      .optional()
      .describe('True if the SQL result exceeded the server row limit.'),
  }),
  errors: [disabled, missing],
  async handler(input, ctx) {
    const canvas = getCanvas();
    if (!canvas) throw ctx.fail('canvas_disabled', 'DataCanvas is disabled on this server.');
    const instance = await canvas.acquire(input.canvas_id, ctx, { signal: ctx.signal });
    return instance.query(input.sql, { signal: ctx.signal });
  },
  format: formatDataframe,
});
