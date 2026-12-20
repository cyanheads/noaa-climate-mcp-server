/**
 * @fileoverview Daily summaries producer and consumers against real DuckDB.
 * @module tests/tools/noaa-climate-dataframe.test
 */
import { createCanvasService } from '@cyanheads/mcp-ts-core/canvas';
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { noaaClimateDataframeDescribe as inspect } from '@/mcp-server/tools/definitions/noaa-climate-dataframe-describe.tool.js';
import { noaaClimateDataframeDrop as drop } from '@/mcp-server/tools/definitions/noaa-climate-dataframe-drop.tool.js';
import { noaaClimateDataframeQuery as query } from '@/mcp-server/tools/definitions/noaa-climate-dataframe-query.tool.js';
import { noaaClimateGetDailySummaries as daily } from '@/mcp-server/tools/definitions/noaa-climate-get-daily-summaries.tool.js';
import { getCanvas, setCanvas } from '@/services/canvas-accessor.js';
import { contractFailure } from '../helpers/contract-failure.js';

const stationId = 'USW00014732';
const input = {
  stationId,
  startDate: '2021-02-01',
  endDate: '2021-02-03',
  units: 'metric' as const,
};
const rows = [
  { DATE: '2021-02-01', STATION: stationId, PRCP: '0' },
  { DATE: '2021-02-02', STATION: stationId, PRCP: '0' },
  { DATE: '2021-02-03', STATION: stationId, PRCP: '0.8', AWND: '11.6', AWND_ATTRIBUTES: ',,W' },
];

afterEach(async () => {
  await getCanvas()?.shutdown(createMockContext());
  setCanvas(undefined);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function stage(limit: number, offset = 0) {
  const result = await runToolContract(daily, {
    ...input,
    datatypeId: ['PRCP', 'AWND'],
    limit,
    offset,
  });
  expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
  const data = daily.output.parse(result.structuredContent);
  expect(result.content).toContainEqual({
    type: 'text',
    text: `\`\`\`json\n${JSON.stringify(data)}\n\`\`\``,
  });
  return data;
}

async function success(...args: Parameters<typeof runToolContract>) {
  const result = await runToolContract(...args);
  expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
  expect(result.content).toEqual([
    { type: 'text', text: `\`\`\`json\n${JSON.stringify(result.structuredContent)}\n\`\`\`` },
  ]);
  return result.structuredContent;
}

it('stages all dates on fresh canvases, including sparse fractional values beyond the page', async () => {
  const canvas = createCanvasService(
    parseConfig({ CANVAS_PROVIDER_TYPE: 'duckdb', CANVAS_DEFAULT_ROW_LIMIT: '2' }),
  );
  if (!canvas) throw new Error('Missing DuckDB provider');
  setCanvas(canvas);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(rows)),
  );
  expect((await stage(3)).canvas_id).toBeUndefined();
  expect(canvas.countForTenant(createMockContext())).toBe(0);
  const first = await stage(1);
  expect(first.results).toEqual([{ date: '2021-02-01', PRCP: { value: 0 } }]);
  expect(first.table).toBe('daily_summaries');
  const { canvas_id } = first;
  expect(canvas_id).toBeTruthy();
  const last = await stage(2, 2);
  expect(last.results).toEqual([
    {
      date: '2021-02-03',
      PRCP: { value: 0.8 },
      AWND: {
        value: 11.6,
        attributes: ',,W',
        flags: { measurement: '', quality: '', source: 'W' },
      },
    },
  ]);
  expect(last.canvas_id).not.toBe(canvas_id);
  expect(canvas.countForTenant(createMockContext())).toBe(2);
  expect(await success(inspect, { canvas_id })).toMatchObject({
    tables: [
      {
        name: 'daily_summaries',
        rowCount: 3,
        columns: expect.arrayContaining([
          { name: 'AWND', type: 'DOUBLE', engineType: 'DOUBLE', nullable: true },
        ]),
      },
    ],
  });
  expect(
    await success(query, {
      canvas_id,
      sql: 'SELECT count(*) AS n, count(AWND) AS winds, max(AWND) AS wind, sum(PRCP) AS total FROM daily_summaries',
    }),
  ).toMatchObject({ rowCount: 1, rows: [{ n: '3', winds: '1', wind: 11.6, total: 0.8 }] });
  expect(
    await success(query, { canvas_id, sql: 'SELECT AWND FROM daily_summaries ORDER BY date' }),
  ).toMatchObject({ rowCount: 2, truncated: true, rows: [{ AWND: null }, { AWND: null }] });
  expect(
    await success(query, {
      canvas_id,
      sql: 'SELECT date, AWND_ATTRIBUTES FROM daily_summaries ORDER BY date LIMIT 2 OFFSET 2',
    }),
  ).toMatchObject({ rowCount: 1, rows: [{ date: '2021-02-03', AWND_ATTRIBUTES: ',,W' }] });
  expect(
    await success(query, { canvas_id, sql: 'SELECT date FROM daily_summaries WHERE false' }),
  ).toMatchObject({ rowCount: 0, rows: [] });
  expect(
    await success(query, {
      canvas_id,
      sql: "SELECT 'a' || chr(10) || '[b](c)' AS \"back```ticks\"",
    }),
  ).toMatchObject({ rows: [{ 'back```ticks': 'a\n[b](c)' }] });
  const refused = await contractFailure(query, { canvas_id, sql: 'DELETE FROM daily_summaries' });
  expect(refused.data.reason).toBe('non_select_statement');
  expect(refused.text).toContain('SELECT');
  expect(await success(drop, { canvas_id })).toEqual({ canvas_id, dropped: true });
  expect(canvas.countForTenant(createMockContext())).toBe(1);
  for (const tool of [drop, inspect, query]) {
    const failure = await contractFailure(tool, {
      canvas_id,
      ...(tool === query && { sql: 'SELECT 1' }),
    });
    expect(failure.data.reason).toBe('canvas_not_found');
    expect(failure.text).toContain(failure.data.recovery?.hint);
    if (tool === drop) expect(failure.text).toContain('Nothing remains');
  }
  expect(await success(inspect, { canvas_id: last.canvas_id })).toMatchObject({
    tables: [{ rowCount: 3 }],
  });
});

it('keeps paging available without a provider and gives consumers actionable guidance', async () => {
  vi.stubEnv('CANVAS_PROVIDER_TYPE', undefined);
  expect(createCanvasService(parseConfig())).toBeUndefined();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(rows)),
  );
  expect((await stage(1)).canvas_id).toBeUndefined();
  for (const tool of [drop, inspect, query]) {
    const sql = tool === query ? { sql: 'SELECT 1' } : {};
    const failure = await contractFailure(tool, { canvas_id: 'abcde_0123', ...sql });
    expect(failure.data.reason).toBe('canvas_disabled');
    expect(failure.text).toContain('CANVAS_PROVIDER_TYPE=duckdb');
    expect((await contractFailure(tool, { canvas_id: 'bad', ...sql })).data.reason).toBe(
      'invalid_arguments',
    );
  }
});
it.each([undefined, 'false', 'true'])(
  'enables deletion only by explicit opt-in (%j)',
  async (value) => {
    vi.resetModules();
    vi.stubEnv('NOAA_ENABLE_DATAFRAME_DROP', value);
    const { noaaClimateDataframeDrop } = await import(
      '@/mcp-server/tools/definitions/noaa-climate-dataframe-drop.tool.js'
    );
    if (value === 'true') expect(noaaClimateDataframeDrop).not.toHaveProperty('__mcpDisabled');
    else
      expect(noaaClimateDataframeDrop).toMatchObject({
        __mcpDisabled: { hint: 'NOAA_ENABLE_DATAFRAME_DROP=true' },
      });
  },
);
it('rejects an invalid destructive gate', async () => {
  vi.resetModules();
  vi.stubEnv('NOAA_ENABLE_DATAFRAME_DROP', 'yes');
  const { dataframeDropEnabled } = await import('@/config/server-config.js');
  expect(dataframeDropEnabled).toThrow('NOAA_ENABLE_DATAFRAME_DROP');
});
