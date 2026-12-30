/**
 * @fileoverview Daily summaries and hourly observations producers and dataframe
 * consumers against real DuckDB.
 * @module tests/tools/noaa-climate-dataframe.test
 */
import { createCanvasService } from '@cyanheads/mcp-ts-core/canvas';
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { noaaClimateDataframeDescribe as inspect } from '@/mcp-server/tools/definitions/noaa-climate-dataframe-describe.tool.js';
import { noaaClimateDataframeDrop as drop } from '@/mcp-server/tools/definitions/noaa-climate-dataframe-drop.tool.js';
import { noaaClimateDataframeQuery as query } from '@/mcp-server/tools/definitions/noaa-climate-dataframe-query.tool.js';
import { noaaClimateGetDailySummaries as daily } from '@/mcp-server/tools/definitions/noaa-climate-get-daily-summaries.tool.js';
import { noaaClimateGetHourlyObservations as hourly } from '@/mcp-server/tools/definitions/noaa-climate-get-hourly-observations.tool.js';
import { getCanvas, setCanvas } from '@/services/canvas-accessor.js';
import {
  SEATAC_DST_FALLBACK_JSON,
  SEATAC_METRIC_DECORATIONS_JSON,
  seatacFullYearRows,
} from '../fixtures/hourly-observations.js';
import { allText } from '../helpers/content.js';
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

function dailySeries(count: number, startIso = '2023-01-01', station = stationId) {
  const startMs = Date.parse(`${startIso}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => ({
    STATION: station,
    DATE: new Date(startMs + i * 86_400_000).toISOString().slice(0, 10),
    TMAX: String(150 + (i % 20)),
    TMAX_ATTRIBUTES: ',,W',
  }));
}

function initDuckDb(overrides: Record<string, string> = {}) {
  const canvas = createCanvasService(parseConfig({ CANVAS_PROVIDER_TYPE: 'duckdb', ...overrides }));
  if (!canvas) throw new Error('Missing DuckDB provider');
  setCanvas(canvas);
  return canvas;
}

it('stages all dates at offset 0 only, including sparse fractional values beyond the page', async () => {
  const canvas = initDuckDb({ CANVAS_DEFAULT_ROW_LIMIT: '2' });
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
  expect(last.canvas_id).toBeUndefined();
  expect(last.table).toBeUndefined();
  expect(canvas.countForTenant(createMockContext())).toBe(1);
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
  expect(canvas.countForTenant(createMockContext())).toBe(0);
  for (const tool of [drop, inspect, query]) {
    const failure = await contractFailure(tool, {
      canvas_id,
      ...(tool === query && { sql: 'SELECT 1' }),
    });
    expect(failure.data.reason).toBe('canvas_not_found');
    expect(failure.text).toContain(failure.data.recovery?.hint);
    if (tool === drop) expect(failure.text).toContain('Nothing remains');
  }
});

it.each([3, 1])(
  'walks offset pages under CANVAS_MAX_CANVASES_PER_TENANT=%i without minting extra canvases',
  async (cap) => {
    const canvas = initDuckDb({ CANVAS_MAX_CANVASES_PER_TENANT: String(cap) });
    const series = dailySeries(25, '2023-01-01', 'USW00023183');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(series)),
    );
    const walkArgs = {
      stationId: 'USW00023183',
      startDate: '2023-01-01',
      endDate: '2023-01-25',
      datatypeId: ['TMAX' as const],
      limit: 5,
    };

    const firstResult = await runToolContract(daily, { ...walkArgs, offset: 0 });
    expect(firstResult.isError, allText(firstResult.content)).not.toBe(true);
    const first = daily.output.parse(firstResult.structuredContent);
    expect(first.canvas_id).toBeTruthy();
    expect(first.table).toBe('daily_summaries');
    expect(first.hasMore).toBe(true);
    expect(first.nextOffset).toBe(5);
    expect(canvas.countForTenant(createMockContext())).toBe(1);

    for (const [offset, expectedCount, expectedNext] of [
      [5, 5, 10],
      [10, 5, 15],
      [15, 5, 20],
      [20, 5, undefined],
      [25, 0, undefined],
    ] as const) {
      const result = await runToolContract(daily, { ...walkArgs, offset });
      expect(result.isError, allText(result.content)).not.toBe(true);
      const data = daily.output.parse(result.structuredContent);
      expect(data.results).toHaveLength(expectedCount);
      expect(data.hasMore).toBe(expectedNext !== undefined);
      expect(data.nextOffset).toBe(expectedNext);
      expect(data.canvas_id).toBeUndefined();
      expect(data.table).toBeUndefined();
      expect(allText(result.content)).toContain(JSON.stringify(data));
      expect(canvas.countForTenant(createMockContext())).toBe(1);
      if (offset === 25) {
        expect(result.structuredContent).toMatchObject({
          exhausted: true,
          notice: expect.stringContaining('Reset offset'),
        });
        expect(allText(result.content)).toContain('Reset offset');
      }
    }

    expect(
      await success(query, {
        canvas_id: first.canvas_id,
        sql: 'SELECT count(*) AS n FROM daily_summaries',
      }),
    ).toMatchObject({ rowCount: 1, rows: [{ n: '25' }] });
  },
);

it('degrades to a page with a composed notice when the tenant canvas cap is full at offset 0', async () => {
  const canvas = initDuckDb({ CANVAS_MAX_CANVASES_PER_TENANT: '1' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(rows)),
  );
  const occupied = await stage(1);
  expect(occupied.canvas_id).toBeTruthy();
  expect(canvas.countForTenant(createMockContext())).toBe(1);

  const largeSeries = dailySeries(1001, '2021-01-01', stationId);
  largeSeries[0] = { ...largeSeries[0]!, TMAX_ATTRIBUTES: ',X,W' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(largeSeries)),
  );

  const result = await runToolContract(daily, {
    stationId: ` ghcnd:${stationId.toLowerCase()} `,
    startDate: '2021-01-01',
    endDate: '2023-10-01',
    datatypeId: ['TMAX'],
    limit: 1001,
    offset: 0,
  });
  expect(result.isError, allText(result.content)).not.toBe(true);
  const data = daily.output.parse(result.structuredContent);
  expect(data.limit).toBe(1000);
  expect(data.results).toHaveLength(1000);
  expect(data.hasMore).toBe(true);
  expect(data.nextOffset).toBe(1000);
  expect(data.canvas_id).toBeUndefined();
  expect(data.table).toBeUndefined();
  expect(canvas.countForTenant(createMockContext())).toBe(1);

  const notice = (result.structuredContent as { notice?: string }).notice ?? '';
  const text = allText(result.content);
  for (const surface of [notice, text]) {
    expect(surface).toContain('clamped to 1000');
    expect(surface).toContain('Normalized station ID');
    expect(surface).toContain('failed a GHCND quality check');
    expect(surface).toContain('canvas cap');
    expect(surface).toContain('offset 1000');
    expect(surface).not.toContain('Pass a canvas_id');
  }
});

it('drops the acquired canvas and degrades to a composed notice when spillover fails at offset 0', async () => {
  const canvas = initDuckDb({ CANVAS_MAX_CANVASES_PER_TENANT: '2' });
  const flaggedRows = [{ ...rows[0]!, PRCP_ATTRIBUTES: ',X,W' }, ...rows.slice(1)];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(flaggedRows)),
  );

  const registerSpy = vi
    .spyOn(canvas.getProvider(), 'registerTable')
    .mockRejectedValueOnce(new Error('disk full'));
  const result = await runToolContract(daily, {
    ...input,
    datatypeId: ['PRCP', 'AWND'],
    limit: 1,
    offset: 0,
  });
  expect(registerSpy).toHaveBeenCalledTimes(1);
  expect(result.isError, allText(result.content)).not.toBe(true);
  const data = daily.output.parse(result.structuredContent);
  expect(data.results).toHaveLength(1);
  expect(data.hasMore).toBe(true);
  expect(data.nextOffset).toBe(1);
  expect(data.canvas_id).toBeUndefined();
  expect(data.table).toBeUndefined();
  expect(canvas.countForTenant(createMockContext())).toBe(0);

  const notice = (result.structuredContent as { notice?: string }).notice ?? '';
  const text = allText(result.content);
  for (const surface of [notice, text]) {
    expect(surface).toContain('failed a GHCND quality check');
    expect(surface).toContain('Could not stage the full series for SQL');
    expect(surface).toContain('offset 1');
  }

  // Secondary canvas.drop failure must not turn the fallback into a throw.
  vi.spyOn(canvas.getProvider(), 'registerTable').mockRejectedValueOnce(new Error('disk full'));
  vi.spyOn(canvas, 'drop').mockRejectedValueOnce(new Error('drop failed'));
  const second = await runToolContract(daily, {
    ...input,
    datatypeId: ['PRCP', 'AWND'],
    limit: 1,
    offset: 0,
  });
  expect(second.isError, allText(second.content)).not.toBe(true);
  expect(daily.output.parse(second.structuredContent).canvas_id).toBeUndefined();
  expect(allText(second.content)).toContain('Could not stage the full series for SQL');
});

it('rethrows caller cancellation during acquire and spillover after dropping any acquired canvas', async () => {
  const canvas = initDuckDb({ CANVAS_MAX_CANVASES_PER_TENANT: '2' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(rows)),
  );

  // Cancellation during acquire: signal is forwarded and canvas is rolled back.
  const acquireController = new AbortController();
  const acquireSpy = vi.spyOn(canvas, 'acquire');
  const origInit = canvas.getProvider().initCanvas.bind(canvas.getProvider());
  vi.spyOn(canvas.getProvider(), 'initCanvas').mockImplementationOnce(async (id, ctx) => {
    await origInit(id, ctx);
    acquireController.abort();
  });
  const acquireCancelled = await contractFailure(
    daily,
    { ...input, datatypeId: ['PRCP', 'AWND'], limit: 1, offset: 0 },
    { context: { signal: acquireController.signal } },
  );
  expect(acquireCancelled.code).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(acquireSpy).toHaveBeenCalledWith(undefined, expect.anything(), {
    signal: acquireController.signal,
  });
  expect(canvas.countForTenant(createMockContext())).toBe(0);

  // Cancellation during spillover: acquired canvas is dropped and call rejects as cancelled.
  const spillController = new AbortController();
  vi.spyOn(canvas.getProvider(), 'registerTable').mockImplementationOnce(async () => {
    spillController.abort();
    throw spillController.signal.reason;
  });
  const spillCancelled = await contractFailure(
    daily,
    { ...input, datatypeId: ['PRCP', 'AWND'], limit: 1, offset: 0 },
    { context: { signal: spillController.signal } },
  );
  expect(spillCancelled.code).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(canvas.countForTenant(createMockContext())).toBe(0);

  // Secondary canvas.drop error during cancellation must not mask cancellation.
  const dropErrController = new AbortController();
  vi.spyOn(canvas.getProvider(), 'registerTable').mockImplementationOnce(async () => {
    dropErrController.abort();
    throw dropErrController.signal.reason;
  });
  vi.spyOn(canvas, 'drop').mockRejectedValueOnce(new Error('drop failed'));
  const dropErrCancelled = await contractFailure(
    daily,
    { ...input, datatypeId: ['PRCP', 'AWND'], limit: 1, offset: 0 },
    { context: { signal: dropErrController.signal } },
  );
  expect(dropErrCancelled.code).toBe(JsonRpcErrorCode.RequestCancelled);
});

it('forwards ctx.signal to canvas.acquire in describe and query', async () => {
  const canvas = initDuckDb();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(rows)),
  );
  const { canvas_id } = await stage(1);
  if (!canvas_id) throw new Error('Expected canvas_id');

  const acquireSpy = vi.spyOn(canvas, 'acquire');
  const liveController = new AbortController();
  const described = await runToolContract(
    inspect,
    { canvas_id },
    { context: { signal: liveController.signal } },
  );
  expect(described.isError, allText(described.content)).not.toBe(true);
  expect(acquireSpy).toHaveBeenLastCalledWith(canvas_id, expect.anything(), {
    signal: liveController.signal,
  });

  const queried = await runToolContract(
    query,
    { canvas_id, sql: 'SELECT count(*) AS n FROM daily_summaries' },
    { context: { signal: liveController.signal } },
  );
  expect(queried.isError, allText(queried.content)).not.toBe(true);
  expect(acquireSpy).toHaveBeenLastCalledWith(canvas_id, expect.anything(), {
    signal: liveController.signal,
  });

  const abortedController = new AbortController();
  abortedController.abort();
  const describeSpy = vi.spyOn(canvas.getProvider(), 'describe');
  const querySpy = vi.spyOn(canvas.getProvider(), 'query');
  expect(
    (
      await contractFailure(
        inspect,
        { canvas_id },
        { context: { signal: abortedController.signal } },
      )
    ).code,
  ).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(
    (
      await contractFailure(
        query,
        { canvas_id, sql: 'SELECT 1' },
        { context: { signal: abortedController.signal } },
      )
    ).code,
  ).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(describeSpy).not.toHaveBeenCalled();
  expect(querySpy).not.toHaveBeenCalled();
});

it('skips canvas staging when the series is empty or fits on the first page', async () => {
  const canvas = initDuckDb();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json([])),
  );
  const emptyResult = await runToolContract(daily, {
    ...input,
    datatypeId: ['PRCP'],
    limit: 5,
    offset: 0,
  });
  expect(emptyResult.isError, JSON.stringify(emptyResult.content)).not.toBe(true);
  const emptyData = daily.output.parse(emptyResult.structuredContent);
  expect(emptyData.canvas_id).toBeUndefined();
  expect(emptyData.table).toBeUndefined();
  expect(emptyResult.structuredContent).toMatchObject({
    totalCount: 0,
    notice: expect.stringContaining('No daily summaries returned'),
  });
  expect(allText(emptyResult.content)).toContain('No daily summaries returned');
  expect(canvas.countForTenant(createMockContext())).toBe(0);

  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(rows)),
  );
  const exactFit = await runToolContract(daily, {
    ...input,
    datatypeId: ['PRCP', 'AWND'],
    limit: 3,
    offset: 0,
  });
  expect(exactFit.isError, JSON.stringify(exactFit.content)).not.toBe(true);
  const fitData = daily.output.parse(exactFit.structuredContent);
  expect(fitData.canvas_id).toBeUndefined();
  expect(fitData.table).toBeUndefined();
  expect(exactFit.structuredContent).not.toHaveProperty('notice');
  expect(canvas.countForTenant(createMockContext())).toBe(0);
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

it('stages hourly_observations into DuckDB at offset 0 with TIMESTAMP, DOUBLE, _RAW, text columns, and duplicate DST rows', async () => {
  const canvas = initDuckDb();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(SEATAC_DST_FALLBACK_JSON, { status: 200 })),
  );

  // Exact fit (4 kept rows after dropping SOD): skips canvas staging.
  const exactRes = await runToolContract(hourly, {
    stationId: 'USW00024233',
    startDate: '2024-11-03',
    endDate: '2024-11-03',
    datatypeId: [
      'HourlyDryBulbTemperature',
      'HourlyPrecipitation',
      'HourlyPresentWeatherType',
      'REM',
    ],
    units: 'standard',
    limit: 4,
    offset: 0,
  });
  expect(exactRes.isError, allText(exactRes.content)).not.toBe(true);
  expect(hourly.output.parse(exactRes.structuredContent).canvas_id).toBeUndefined();
  expect(canvas.countForTenant(createMockContext())).toBe(0);

  // Page smaller than total at offset 0: stages all 4 rows including both 01:53:00 rows.
  const stagedRes = await runToolContract(hourly, {
    stationId: 'USW00024233',
    startDate: '2024-11-03',
    endDate: '2024-11-03',
    datatypeId: [
      'HourlyDryBulbTemperature',
      'HourlyPrecipitation',
      'HourlyPresentWeatherType',
      'REM',
    ],
    units: 'standard',
    limit: 2,
    offset: 0,
  });
  expect(stagedRes.isError, allText(stagedRes.content)).not.toBe(true);
  const staged = hourly.output.parse(stagedRes.structuredContent);
  expect(staged.results).toHaveLength(2);
  expect(staged.table).toBe('hourly_observations');
  const { canvas_id } = staged;
  expect(canvas_id).toBeTruthy();
  expect(canvas.countForTenant(createMockContext())).toBe(1);

  // Follow-up offset page omits canvas_id/table and mints no new canvas.
  const page2Res = await runToolContract(hourly, {
    stationId: 'USW00024233',
    startDate: '2024-11-03',
    endDate: '2024-11-03',
    datatypeId: [
      'HourlyDryBulbTemperature',
      'HourlyPrecipitation',
      'HourlyPresentWeatherType',
      'REM',
    ],
    units: 'standard',
    limit: 2,
    offset: 2,
  });
  const page2 = hourly.output.parse(page2Res.structuredContent);
  expect(page2.canvas_id).toBeUndefined();
  expect(page2.table).toBeUndefined();
  expect(canvas.countForTenant(createMockContext())).toBe(1);

  expect(await success(inspect, { canvas_id })).toMatchObject({
    tables: [
      {
        name: 'hourly_observations',
        rowCount: 4,
        columns: expect.arrayContaining([
          { name: 'stationId', type: 'VARCHAR', engineType: 'VARCHAR', nullable: true },
          { name: 'date', type: 'TIMESTAMP', engineType: 'TIMESTAMP', nullable: true },
          { name: 'reportType', type: 'VARCHAR', engineType: 'VARCHAR', nullable: true },
          {
            name: 'HourlyDryBulbTemperature',
            type: 'DOUBLE',
            engineType: 'DOUBLE',
            nullable: true,
          },
          {
            name: 'HourlyDryBulbTemperature_RAW',
            type: 'VARCHAR',
            engineType: 'VARCHAR',
            nullable: true,
          },
          { name: 'HourlyPrecipitation', type: 'DOUBLE', engineType: 'DOUBLE', nullable: true },
          {
            name: 'HourlyPrecipitation_RAW',
            type: 'VARCHAR',
            engineType: 'VARCHAR',
            nullable: true,
          },
          {
            name: 'HourlyPresentWeatherType',
            type: 'VARCHAR',
            engineType: 'VARCHAR',
            nullable: true,
          },
          { name: 'REM', type: 'VARCHAR', engineType: 'VARCHAR', nullable: true },
        ]),
      },
    ],
  });

  // Duplicate 2024-11-03T01:53:00 rows, trace precipitation (`DOUBLE` NULL + `_RAW = 'T'`), and pipes query accurately.
  expect(
    await success(query, {
      canvas_id,
      sql: "SELECT count(*) AS total, sum(CASE WHEN date = TIMESTAMP '2024-11-03 01:53:00' THEN 1 ELSE 0 END) AS dst_dups, sum(CASE WHEN HourlyPrecipitation IS NULL AND HourlyPrecipitation_RAW = 'T' THEN 1 ELSE 0 END) AS traces, count(HourlyPresentWeatherType) AS wx_rows FROM hourly_observations",
    }),
  ).toMatchObject({
    rowCount: 1,
    rows: [{ total: '4', dst_dups: '2', traces: '1', wx_rows: '1' }],
  });

  // Drop and verify recovery hint names both daily and hourly producers.
  expect(await success(drop, { canvas_id })).toEqual({ canvas_id, dropped: true });
  for (const tool of [inspect, query]) {
    const failure = await contractFailure(tool, {
      canvas_id,
      ...(tool === query && { sql: 'SELECT 1' }),
    });
    expect(failure.data.reason).toBe('canvas_not_found');
    expect(failure.data.recovery?.hint).toContain('noaa_climate_get_daily_summaries');
    expect(failure.data.recovery?.hint).toContain('noaa_climate_get_hourly_observations');
  }
});

it('stages decorated metric cells and full-year 13,979-row Sea-Tac hourly series into DuckDB at default settings', async () => {
  const canvas = initDuckDb();

  // Decorated cells: 0.805V -> DOUBLE 0.805 + _RAW '0.805V', * -> NULL + '*', VRB -> NULL + 'VRB', T -> NULL + 'T'.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(SEATAC_METRIC_DECORATIONS_JSON, { status: 200 })),
  );
  const decRes = await runToolContract(hourly, {
    stationId: 'USW00024233',
    startDate: '2024-12-10',
    endDate: '2024-12-28',
    units: 'metric',
    limit: 2,
  });
  const decData = hourly.output.parse(decRes.structuredContent);
  expect(decData.canvas_id).toBeTruthy();
  expect(
    await success(query, {
      canvas_id: decData.canvas_id,
      sql: 'SELECT HourlyVisibility, HourlyVisibility_RAW, HourlyWindDirection, HourlyWindDirection_RAW, HourlyPrecipitation, HourlyPrecipitation_RAW FROM hourly_observations ORDER BY date',
    }),
  ).toMatchObject({
    rowCount: 5,
    rows: [
      {
        HourlyVisibility: 3.219,
        HourlyVisibility_RAW: '3.219',
        HourlyWindDirection: null,
        HourlyWindDirection_RAW: 'VRB',
        HourlyPrecipitation: null,
        HourlyPrecipitation_RAW: null,
      },
      {
        HourlyVisibility: 2.816,
        HourlyVisibility_RAW: '2.816V',
        HourlyWindDirection: 30,
        HourlyWindDirection_RAW: '030',
        HourlyPrecipitation: null,
        HourlyPrecipitation_RAW: null,
      },
      {
        HourlyVisibility: 0.805,
        HourlyVisibility_RAW: '0.805V',
        HourlyWindDirection: 50,
        HourlyWindDirection_RAW: '050',
        HourlyPrecipitation: null,
        HourlyPrecipitation_RAW: null,
      },
      {
        HourlyVisibility: 16.093,
        HourlyVisibility_RAW: '16.093',
        HourlyWindDirection: 130,
        HourlyWindDirection_RAW: '130',
        HourlyPrecipitation: null,
        HourlyPrecipitation_RAW: 'T',
      },
      {
        HourlyVisibility: null,
        HourlyVisibility_RAW: '*',
        HourlyWindDirection: 170,
        HourlyWindDirection_RAW: '170',
        HourlyPrecipitation: null,
        HourlyPrecipitation_RAW: null,
      },
    ],
  });

  // Full-year Sea-Tac 2024 (14,357 raw -> 13,979 kept) at default limit 25 and default 8 datatypes.
  const fullYear = seatacFullYearRows();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(fullYear)),
  );
  const yearRes = await runToolContract(hourly, {
    stationId: 'USW00024233',
    startDate: '2024-01-01',
    endDate: '2024-12-31',
    units: 'standard',
  });
  expect(yearRes.isError, allText(yearRes.content)).not.toBe(true);
  const yearData = hourly.output.parse(yearRes.structuredContent);
  expect(yearData.results).toHaveLength(25);
  expect(yearData.hasMore).toBe(true);
  expect(yearData.nextOffset).toBe(25);
  expect(yearData.table).toBe('hourly_observations');
  expect(yearData.canvas_id).toBeTruthy();
  expect(yearRes.structuredContent).toMatchObject({ totalCount: 13_979 });

  expect(
    await success(query, {
      canvas_id: yearData.canvas_id,
      sql: "SELECT count(*) AS n, sum(CASE WHEN HourlyVisibility_RAW = '0.50V' THEN 1 ELSE 0 END) AS var_vis, sum(CASE WHEN HourlyWindSpeed IS NULL AND HourlyWindSpeed_RAW = '*' THEN 1 ELSE 0 END) AS err_wind, sum(CASE WHEN date = TIMESTAMP '2024-11-03 01:53:00' THEN 1 ELSE 0 END) AS dst_dups FROM hourly_observations",
    }),
  ).toMatchObject({
    rowCount: 1,
    rows: [{ n: '13979', var_vis: '1', err_wind: '1', dst_dups: '2' }],
  });
  expect(canvas.countForTenant(createMockContext())).toBe(2);
});

it('handles hourly_observations capacity cap, spillover failure drop, and cancellation rollback cleanly', async () => {
  const capCanvas = initDuckDb({ CANVAS_MAX_CANVASES_PER_TENANT: '1' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(SEATAC_DST_FALLBACK_JSON, { status: 200 })),
  );

  // Fill the 1-canvas cap first.
  const first = hourly.output.parse(
    (
      await runToolContract(hourly, {
        stationId: 'USW00024233',
        startDate: '2024-11-03',
        endDate: '2024-11-03',
        limit: 1,
      })
    ).structuredContent,
  );
  expect(first.canvas_id).toBeTruthy();

  // Next offset-0 call degrades with capacity-cap notice.
  const capRes = await runToolContract(hourly, {
    stationId: 'USW00024233',
    startDate: '2024-11-03',
    endDate: '2024-11-03',
    limit: 1,
  });
  expect(capRes.isError, allText(capRes.content)).not.toBe(true);
  expect(hourly.output.parse(capRes.structuredContent).canvas_id).toBeUndefined();
  expect((capRes.structuredContent as { notice?: string }).notice).toContain('canvas cap');
  expect(allText(capRes.content)).toContain('offset 1');
  await capCanvas.shutdown(createMockContext());

  // Fresh provider (cap 2) for spillover failure, drop failure, and cancellation rollback.
  const canvas = initDuckDb({ CANVAS_MAX_CANVASES_PER_TENANT: '2' });

  vi.spyOn(canvas.getProvider(), 'registerTable').mockRejectedValueOnce(new Error('disk full'));
  const spillFail = await runToolContract(hourly, {
    stationId: 'USW00024233',
    startDate: '2024-11-03',
    endDate: '2024-11-03',
    limit: 1,
  });
  expect(spillFail.isError, allText(spillFail.content)).not.toBe(true);
  expect(hourly.output.parse(spillFail.structuredContent).canvas_id).toBeUndefined();
  expect(allText(spillFail.content)).toContain('Could not stage the full series for SQL');
  expect(canvas.countForTenant(createMockContext())).toBe(0);

  // Secondary canvas.drop error during spillover fallback must not throw.
  vi.spyOn(canvas.getProvider(), 'registerTable').mockRejectedValueOnce(new Error('disk full'));
  vi.spyOn(canvas, 'drop').mockRejectedValueOnce(new Error('drop failed'));
  const dropFail = await runToolContract(hourly, {
    stationId: 'USW00024233',
    startDate: '2024-11-03',
    endDate: '2024-11-03',
    limit: 1,
  });
  expect(dropFail.isError, allText(dropFail.content)).not.toBe(true);
  expect(hourly.output.parse(dropFail.structuredContent).canvas_id).toBeUndefined();
  expect(allText(dropFail.content)).toContain('Could not stage the full series for SQL');

  // Reset provider so leaked canvas from mocked drop failure doesn't affect rollback assertions.
  await canvas.shutdown(createMockContext());
  const cancelCanvas = initDuckDb({ CANVAS_MAX_CANVASES_PER_TENANT: '2' });

  // Cancellation during acquire forwards ctx.signal and rolls back.
  const acquireCtrl = new AbortController();
  const origInit = cancelCanvas.getProvider().initCanvas.bind(cancelCanvas.getProvider());
  vi.spyOn(cancelCanvas.getProvider(), 'initCanvas').mockImplementationOnce(async (id, ctx) => {
    await origInit(id, ctx);
    acquireCtrl.abort();
  });
  const acquireCancelled = await contractFailure(
    hourly,
    {
      stationId: 'USW00024233',
      startDate: '2024-11-03',
      endDate: '2024-11-03',
      limit: 1,
    },
    { context: { signal: acquireCtrl.signal } },
  );
  expect(acquireCancelled.code).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(cancelCanvas.countForTenant(createMockContext())).toBe(0);

  // Cancellation during spillover drops acquired canvas and rethrows RequestCancelled.
  const spillCtrl = new AbortController();
  vi.spyOn(cancelCanvas.getProvider(), 'registerTable').mockImplementationOnce(async () => {
    spillCtrl.abort();
    throw spillCtrl.signal.reason;
  });
  const cancelled = await contractFailure(
    hourly,
    {
      stationId: 'USW00024233',
      startDate: '2024-11-03',
      endDate: '2024-11-03',
      limit: 1,
    },
    { context: { signal: spillCtrl.signal } },
  );
  expect(cancelled.code).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(cancelCanvas.countForTenant(createMockContext())).toBe(0);

  // Secondary drop error during cancellation must not mask RequestCancelled.
  const dropErrCtrl = new AbortController();
  vi.spyOn(cancelCanvas.getProvider(), 'registerTable').mockImplementationOnce(async () => {
    dropErrCtrl.abort();
    throw dropErrCtrl.signal.reason;
  });
  vi.spyOn(cancelCanvas, 'drop').mockRejectedValueOnce(new Error('drop failed'));
  const dropErrCancelled = await contractFailure(
    hourly,
    {
      stationId: 'USW00024233',
      startDate: '2024-11-03',
      endDate: '2024-11-03',
      limit: 1,
    },
    { context: { signal: dropErrCtrl.signal } },
  );
  expect(dropErrCancelled.code).toBe(JsonRpcErrorCode.RequestCancelled);
});
