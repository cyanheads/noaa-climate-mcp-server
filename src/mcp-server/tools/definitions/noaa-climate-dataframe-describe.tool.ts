/**
 * @fileoverview Inspect staged NOAA table metadata.
 * @module mcp-server/tools/definitions/noaa-climate-dataframe-describe.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';

import { getCanvas } from '@/services/canvas-accessor.js';
import { canvasId, disabled, formatDataframe, missing } from './shared/dataframe.js';

/** List table and column names before querying. */
export const noaaClimateDataframeDescribe = tool('noaa_climate_dataframe_describe', {
  title: 'Describe NOAA Staged Data',
  description:
    'List the tables, rows and column types staged by noaa_climate_get_daily_summaries or noaa_climate_get_hourly_observations before writing SQL for noaa_climate_dataframe_query.',
  annotations: { readOnlyHint: true, openWorldHint: false },
  input: z.object({ canvas_id: canvasId }),
  output: z.object({
    tables: z
      .array(
        z
          .object({
            name: z.string().describe('SQL table name.'),
            rowCount: z.number().describe('Rows staged.'),
            columns: z
              .array(
                z
                  .object({
                    name: z.string().describe('SQL column name.'),
                    type: z.string().describe('Column type.'),
                    nullable: z.boolean().optional().describe('Whether the column accepts null.'),
                    engineType: z.string().optional().describe('Exact DuckDB type.'),
                  })
                  .describe('Column details.'),
              )
              .describe('All available columns.'),
          })
          .describe('One staged table.'),
      )
      .describe('Tables on this canvas.'),
  }),
  errors: [disabled, missing],
  async handler(input, ctx) {
    const canvas = getCanvas();
    if (!canvas) throw ctx.fail('canvas_disabled', 'DataCanvas is disabled on this server.');
    const instance = await canvas.acquire(input.canvas_id, ctx, { signal: ctx.signal });
    return { tables: await instance.describe({ signal: ctx.signal }) };
  },
  format: formatDataframe,
});
