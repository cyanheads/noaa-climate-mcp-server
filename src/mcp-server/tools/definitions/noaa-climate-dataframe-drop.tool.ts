/**
 * @fileoverview Release an isolated staged NOAA canvas.
 * @module mcp-server/tools/definitions/noaa-climate-dataframe-drop.tool
 */
import { disabledTool, tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { dataframeDropEnabled } from '@/config/server-config.js';
import { getCanvas } from '@/services/canvas-accessor.js';
import { canvasId, disabled, formatDataframe } from './shared/dataframe.js';

const drop = tool('noaa_climate_dataframe_drop', {
  title: 'Drop NOAA Staged Data',
  description:
    'Permanently discard the entire local canvas staged by noaa_climate_get_daily_summaries or noaa_climate_get_hourly_observations. All holders of this canvas_id lose access. NOAA observations remain unchanged.',
  annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
  input: z.object({ canvas_id: canvasId }),
  output: z.object({
    canvas_id: canvasId,
    dropped: z.literal(true).describe('The canvas was removed.'),
  }),
  errors: [
    disabled,
    {
      reason: 'canvas_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The canvas is absent or expired.',
      recovery: 'Nothing remains to remove. No retry is needed.',
    },
  ],
  async handler(input, ctx) {
    const canvas = getCanvas();
    if (!canvas) throw ctx.fail('canvas_disabled', 'DataCanvas is disabled on this server.');
    if (!(await canvas.drop(input.canvas_id, ctx)))
      throw ctx.fail('canvas_not_found', 'The canvas is already absent.');
    return { canvas_id: input.canvas_id, dropped: true as const };
  },
  format: formatDataframe,
});
/** Disabled by default, with an operator hint in the manifest. */
export const noaaClimateDataframeDrop = dataframeDropEnabled()
  ? drop
  : disabledTool(drop, {
      reason: 'Canvas deletion is disabled.',
      hint: 'NOAA_ENABLE_DATAFRAME_DROP=true',
    });
