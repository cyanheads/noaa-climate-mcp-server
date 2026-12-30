/**
 * @fileoverview Wire-contract tests for `noaa_climate_get_hourly_observations`:
 * aliases, date bounds, LCDv2 cell parsing, notices, pagination, error routing,
 * `formatDataframe` parity, and linear-time input validation.
 * @module tests/tools/noaa-climate-get-hourly-observations.tool.test
 */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { noaaClimateGetHourlyObservations as hourly } from '@/mcp-server/tools/definitions/noaa-climate-get-hourly-observations.tool.js';
import {
  DEFAULT_HOURLY_DATATYPES,
  HourlyDatatype,
  LCDV2_DOI,
} from '@/services/hourly-observations.js';
import {
  CENTRAL_PARK_PIPE_WX_JSON,
  DENVER_WINTER_JSON,
  REVERSED_DATES_400_JSON,
  SEATAC_1962_SAO_JSON,
  SEATAC_DST_FALLBACK_JSON,
  SEATAC_METRIC_DECORATIONS_JSON,
  SEATAC_PAIR_METRIC_JSON,
  SEATAC_STANDARD_DECORATIONS_JSON,
  SEATAC_WINDOW_A_STANDARD_JSON,
  SEATAC_WINDOW_B_STANDARD_JSON,
  TOKYO_INTL_JSON,
} from '../fixtures/hourly-observations.js';
import { allText } from '../helpers/content.js';
import { contractFailure } from '../helpers/contract-failure.js';
import { expectLinearCpu } from '../helpers/linear-cpu.js';

const baseInput = {
  stationId: 'USW00024233',
  startDate: '2024-11-19T17:00:00',
  endDate: '2024-11-19T20:00:00',
};

function serve(body: unknown, status = 200, extraHeaders?: Record<string, string>) {
  const fetchMock = vi.fn(async (_url: string) =>
    typeof body === 'string'
      ? new Response(body, {
          status,
          headers: { 'Content-Type': 'application/json;charset=utf-8', ...extraHeaders },
        })
      : Response.json(body, { status, ...(extraHeaders && { headers: extraHeaders }) }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function call(args: Record<string, unknown> = {}) {
  const result = await runToolContract(hourly, args as never);
  const text = allText(result.content);
  expect(result.isError, text).not.toBe(true);
  const data = hourly.output.parse(result.structuredContent);
  expect(text).toContain(JSON.stringify(data));
  return { data, text, wire: result.structuredContent };
}

it('returns distinct sub-daily windows for Sea-Tac bomb cyclone (Window A vs Window B) with 1 request each', async () => {
  const mockA = serve(SEATAC_WINDOW_A_STANDARD_JSON);
  const winA = await call({ ...baseInput, units: 'standard' });
  expect(mockA).toHaveBeenCalledTimes(1);
  const paramsA = new URL(String(mockA.mock.calls[0]?.[0])).searchParams;
  expect(Object.fromEntries(paramsA)).toEqual({
    dataset: 'local-climatological-data-v2',
    stations: 'USW00024233',
    dataTypes: DEFAULT_HOURLY_DATATYPES.join(','),
    startDate: '2024-11-19T17:00:00',
    endDate: '2024-11-19T20:00:00',
    units: 'standard',
    format: 'json',
  });
  expect(paramsA.has('includeAttributes')).toBe(false);

  expect(winA.data).toMatchObject({
    stationId: 'USW00024233',
    timeScale: 'local_standard_time',
    doi: LCDV2_DOI,
    units: 'standard',
    limit: 25,
    offset: 0,
    hasMore: false,
  });
  expect(winA.wire).toMatchObject({ totalCount: 4 });
  expect(winA.data.results.map((r) => `${r.date} ${r.reportType}`)).toEqual([
    '2024-11-19T17:53:00 FM-15',
    '2024-11-19T18:53:00 FM-15',
    '2024-11-19T19:00:00 FM-12',
    '2024-11-19T19:53:00 FM-15',
  ]);
  expect(winA.data.results[0]).toMatchObject({
    HourlyDryBulbTemperature: { value: 47 },
    HourlyWindSpeed: { value: 30 },
    HourlyWindGustSpeed: { value: 52 },
    HourlyVisibility: { value: 10 },
    HourlyPrecipitation: { raw: 'T', trace: true },
  });
  expect(winA.data.results[0]?.HourlyPrecipitation).not.toHaveProperty('value');
  expect(winA.data.results[1]).toMatchObject({
    HourlyDryBulbTemperature: { value: 44 },
    HourlyWindSpeed: { value: 34 },
    HourlyWindGustSpeed: { value: 52 },
    HourlyVisibility: { value: 8 },
    HourlyPrecipitation: { value: 0.03 },
  });
  expect(winA.data.results[3]).toMatchObject({
    HourlyDryBulbTemperature: { value: 43 },
    HourlyWindSpeed: { value: 29 },
    HourlyWindGustSpeed: { value: 46 },
    HourlyVisibility: { value: 9 },
    HourlyPrecipitation: { value: 0.02 },
  });

  const mockB = serve(SEATAC_WINDOW_B_STANDARD_JSON);
  const winB = await call({
    stationId: 'USW00024233',
    startDate: '2024-11-19T06:00:00',
    endDate: '2024-11-19T09:00:00',
    units: 'standard',
  });
  expect(mockB).toHaveBeenCalledTimes(1);
  expect(winB.data.results.map((r) => r.date)).toEqual([
    '2024-11-19T06:53:00',
    '2024-11-19T07:00:00',
    '2024-11-19T07:53:00',
    '2024-11-19T08:53:00',
  ]);
  expect(winB.data.results[0]?.HourlyWindDirection).toEqual({ raw: 'VRB', variable: true });
  expect(winB.data.results[0]?.HourlyWindDirection).not.toHaveProperty('value');
});

it('defaults to metric and supports combined inputAliases, lowercase GHCND:, bare endDate, blank units, deduplication, and limit clamping', async () => {
  const mock = serve(SEATAC_WINDOW_A_STANDARD_JSON);
  const { data, wire, text } = await call({
    station: ' ghcnd:usw00024233 ',
    datatypes: ['HourlyDryBulbTemperature', 'HourlyPrecipitation', 'HourlyDryBulbTemperature'],
    startDate: '2024-11-19T17:00:00',
    endDate: '2024-11-19',
    units: '',
    limit: 1001,
    offset: 0,
  });

  expect(mock).toHaveBeenCalledTimes(1);
  const params = new URL(String(mock.mock.calls[0]?.[0])).searchParams;
  expect(Object.fromEntries(params)).toEqual({
    dataset: 'local-climatological-data-v2',
    stations: 'USW00024233',
    dataTypes: 'HourlyDryBulbTemperature,HourlyPrecipitation',
    startDate: '2024-11-19T17:00:00',
    endDate: '2024-11-19',
    units: 'metric',
    format: 'json',
  });
  expect(data).toMatchObject({
    stationId: 'USW00024233',
    units: 'metric',
    limit: 1000,
    unitLabels: { HourlyDryBulbTemperature: '°C', HourlyPrecipitation: 'mm' },
  });
  expect(wire).toMatchObject({
    totalCount: 4,
    notice: expect.stringContaining('clamped to 1000'),
  });
  expect(text).toContain('Normalized station ID');
  expect(text).toContain('clamped to 1000');
});

it.each([
  ['dataTypes array', { dataTypes: ['HourlyDryBulbTemperature'] }],
  ['datatypes case-folded', { datatypes: ['HourlyDryBulbTemperature'] }],
  ['data_types snake-case', { data_types: ['HourlyDryBulbTemperature'] }],
  ['datatype singular lone string', { datatype: 'HourlyDryBulbTemperature' }],
  ['dataType camelCase array', { dataType: ['HourlyDryBulbTemperature'] }],
])('accepts inputAlias variant %s', async (_label, aliasArgs) => {
  const mock = serve(SEATAC_WINDOW_A_STANDARD_JSON);
  await call({
    station: 'USW00024233',
    startDate: '2024-11-19T17:00:00',
    endDate: '2024-11-19T20:00:00',
    ...aliasArgs,
  });
  expect(new URL(String(mock.mock.calls[0]?.[0])).searchParams.get('dataTypes')).toBe(
    'HourlyDryBulbTemperature',
  );
});

it('preserves pipe characters in HourlyPresentWeatherType, raw REM, international IDs, 1962 SAO, Denver -16/SOM, and DST duplicates', async () => {
  serve(CENTRAL_PARK_PIPE_WX_JSON);
  const nyc = await call({
    stationId: 'USW00094728',
    startDate: '2024-01-15',
    endDate: '2024-01-15',
    datatypeId: ['HourlyDryBulbTemperature', 'HourlyPresentWeatherType', 'REM'],
    units: 'standard',
  });
  expect(nyc.data.results[0]?.HourlyPresentWeatherType).toBe('-SN:03 |SN |SN');
  expect(nyc.data.results[0]?.REM).toContain('$');
  expect(nyc.text).toContain('-SN:03 |SN |SN');
  expect(nyc.data.unitLabels).toEqual({ HourlyDryBulbTemperature: '°F' });

  serve(TOKYO_INTL_JSON);
  const tokyo = await call({
    stationId: 'JAI0000RJTT',
    startDate: '2024-11-19',
    endDate: '2024-11-19',
    units: 'standard',
  });
  expect(tokyo.data.stationId).toBe('JAI0000RJTT');
  expect(tokyo.data.results).toHaveLength(2);

  serve(SEATAC_1962_SAO_JSON);
  const sao = await call({
    stationId: 'USW00024233',
    startDate: '1962-10-12',
    endDate: '1962-10-12',
    units: 'standard',
  });
  expect(sao.data.results).toHaveLength(2);
  expect(sao.data.results[0]?.reportType).toBe('SAO');

  serve(DENVER_WINTER_JSON);
  const denver = await call({
    stationId: 'USW00003017',
    startDate: '2024-01-01',
    endDate: '2024-01-31',
    units: 'standard',
  });
  expect(denver.data.results).toHaveLength(2);
  expect(denver.data.results[1]?.HourlyDryBulbTemperature).toEqual({ value: -16 });

  serve(SEATAC_DST_FALLBACK_JSON);
  const dst = await call({
    stationId: 'USW00024233',
    startDate: '2024-11-03',
    endDate: '2024-11-03',
    units: 'standard',
  });
  expect(dst.data.results.filter((r) => r.date === '2024-11-03T01:53:00')).toHaveLength(2);
});

it('counts suspect and erroneous cells page-locally and handles pagination and offset exhaustion', async () => {
  const rows = [
    {
      STATION: 'USW00024233',
      DATE: '2024-11-19T01:00:00',
      REPORT_TYPE: 'FM-15',
      HourlyDryBulbTemperature: '12.3s',
      HourlyVisibility: '0.50Vs',
      HourlyWindSpeed: '*',
    },
    {
      STATION: 'USW00024233',
      DATE: '2024-11-19T02:00:00',
      REPORT_TYPE: 'FM-15',
      HourlyDryBulbTemperature: '10.0',
      HourlyVisibility: '*',
    },
    {
      STATION: 'USW00024233',
      DATE: '2024-11-19T03:00:00',
      REPORT_TYPE: 'FM-15',
      HourlyDryBulbTemperature: '9.5s',
    },
    {
      STATION: 'USW00024233',
      DATE: '2024-11-19T04:00:00',
      REPORT_TYPE: 'FM-15',
      HourlyDryBulbTemperature: '9.0',
    },
  ];
  serve(rows);

  // Page 0: 2 suspect (12.3s, 0.50Vs) + 1 erroneous (*)
  const p0 = await call({
    stationId: 'USW00024233',
    startDate: '2024-11-19',
    endDate: '2024-11-19',
    limit: 1,
    offset: 0,
  });
  expect(p0.data).toMatchObject({ hasMore: true, nextOffset: 1 });
  expect(p0.wire).toMatchObject({
    totalCount: 4,
    notice: expect.stringContaining('2 suspect and 1 erroneous'),
  });
  expect(p0.text).toContain('2 suspect and 1 erroneous');

  // Page 1: 1 erroneous only
  const p1 = await call({
    stationId: 'USW00024233',
    startDate: '2024-11-19',
    endDate: '2024-11-19',
    limit: 1,
    offset: 1,
  });
  expect(p1.wire).toMatchObject({ notice: expect.stringContaining('1 erroneous') });
  expect(p1.text).not.toContain('suspect');

  // Page 2: 1 suspect only
  const p2 = await call({
    stationId: 'USW00024233',
    startDate: '2024-11-19',
    endDate: '2024-11-19',
    limit: 1,
    offset: 2,
  });
  expect(p2.wire).toMatchObject({ notice: expect.stringContaining('1 suspect') });
  expect(p2.text).not.toContain('erroneous');

  // Page 3: clean row, no notice
  const p3 = await call({
    stationId: 'USW00024233',
    startDate: '2024-11-19',
    endDate: '2024-11-19',
    limit: 1,
    offset: 3,
  });
  expect(p3.data).toMatchObject({ hasMore: false });
  expect(p3.data.nextOffset).toBeUndefined();
  expect(p3.wire).not.toHaveProperty('notice');

  // Page 4: exhausted offset
  const p4 = await call({
    stationId: 'USW00024233',
    startDate: '2024-11-19',
    endDate: '2024-11-19',
    limit: 1,
    offset: 4,
  });
  expect(p4.data.results).toEqual([]);
  expect(p4.wire).toMatchObject({
    exhausted: true,
    notice: expect.stringContaining('Reset offset to 0'),
  });
  expect(p4.text).toContain('Reset offset to 0');
});

it('handles empty HTTP 200 body with coverage/lag notice and distinguishes from exhaustion', async () => {
  const mock = serve('');
  const { data, wire, text } = await call({
    stationId: 'USC00458508',
    startDate: '2024-11-19',
    endDate: '2024-11-20',
    limit: 1001,
    offset: 5,
  });
  expect(mock).toHaveBeenCalledTimes(1);
  expect(data).toMatchObject({
    stationId: 'USC00458508',
    doi: LCDV2_DOI,
    results: [],
    limit: 1000,
    hasMore: false,
  });
  expect(wire).toMatchObject({
    totalCount: 0,
    notice: expect.stringContaining(LCDV2_DOI),
  });
  expect(wire).not.toHaveProperty('exhausted');
  expect(text).toContain('publication lag');
  expect(text).toContain('clamped to 1000');
});

it.each([
  ['stations plural rejected', { ...baseInput, stations: ['USW00024233'] }],
  ['alias beside canonical stationId', { ...baseInput, station: 'USW00024233' }],
  [
    'alias beside canonical datatypeId',
    { ...baseInput, datatypeId: ['HourlyDryBulbTemperature'], dataTypes: ['HourlyWindSpeed'] },
  ],
  ['COOP namespace rejected', { ...baseInput, stationId: 'COOP:454769' }],
  ['unknown datatypeId rejected', { ...baseInput, datatypeId: ['NOT_A_REAL_DATATYPE'] }],
  ['empty datatypeId rejected', { ...baseInput, datatypeId: [] }],
  ['non-existent Feb 30', { ...baseInput, startDate: '2024-02-30' }],
  ['non-leap Feb 29', { ...baseInput, endDate: '2023-02-29' }],
  ['hour 25 rejected', { ...baseInput, startDate: '2024-11-19T25:00:00' }],
  ['minute 60 rejected', { ...baseInput, endDate: '2024-11-19T12:60:00' }],
  ['Z suffix rejected', { ...baseInput, startDate: '2024-11-19T17:00:00Z' }],
  ['offset suffix rejected', { ...baseInput, endDate: '2024-11-19T20:00:00-08:00' }],
  ['space separator rejected', { ...baseInput, startDate: '2024-11-19 17:00:00' }],
  ['units native rejected', { ...baseInput, units: 'native' }],
  ['limit 0 rejected', { ...baseInput, limit: 0 }],
  ['negative offset rejected', { ...baseInput, offset: -1 }],
])('rejects invalid input (%s) before fetching', async (_label, args) => {
  const mock = serve([]);
  const failure = await contractFailure(hourly, args as never);
  expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
  expect(mock).not.toHaveBeenCalled();
});

it.each([
  ['reversed datetime bounds', '2024-11-19T20:00:00', '2024-11-19T17:00:00'],
  ['reversed bare dates', '2024-11-20', '2024-11-19'],
  ['datetime next day after bare endDate', '2024-11-20T00:00:00', '2024-11-19'],
])(
  'rejects %s locally as validation_error without fetching',
  async (_label, startDate, endDate) => {
    const mock = serve([]);
    const failure = await contractFailure(hourly, {
      stationId: 'USW00024233',
      startDate,
      endDate,
    });
    expect(failure.data.reason).toBe('validation_error');
    expect(failure.text).toContain('startDate on or before endDate');
    expect(mock).not.toHaveBeenCalled();
  },
);

it('rejects limit above 1000 when NOAA_CLAMP_LIMITS=false', async () => {
  vi.resetModules();
  vi.stubEnv('NOAA_CLAMP_LIMITS', 'false');
  const { noaaClimateGetHourlyObservations } = await import(
    '@/mcp-server/tools/definitions/noaa-climate-get-hourly-observations.tool.js'
  );
  const mock = serve([]);
  const failure = await contractFailure(noaaClimateGetHourlyObservations, {
    ...baseInput,
    limit: 1001,
  });
  expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
  expect(mock).not.toHaveBeenCalled();
});

it.each([
  [200, '<html>maintenance</html>', 'service_unavailable', 'HTML page', 4],
  [503, {}, 'service_unavailable', 'HTTP 503', 4],
  [400, REVERSED_DATES_400_JSON, 'validation_error', 'start date can not be after', 1],
  [429, {}, 'rate_limited', 'HTTP 429', 4],
  [504, {}, undefined, 'HTTP 504', 4],
] as const)(
  'routes HTTP %i through the retry loop and declared error contract',
  async (status, body, reason, phrase, attempts) => {
    vi.useFakeTimers();
    const mock = serve(body, status);
    const pending = contractFailure(hourly, baseInput);
    await vi.advanceTimersByTimeAsync(10_000);
    const failure = await pending;
    expect(mock).toHaveBeenCalledTimes(attempts);
    expect(failure.data.reason).toBe(reason);
    expect(failure.message).toContain(phrase);
    expect(failure.text).toContain(phrase);
    if (reason) expect(failure.text).toContain(failure.data.recovery?.hint);
    else expect(failure.code).toBe(JsonRpcErrorCode.Timeout);
  },
);

it('distinguishes malformed upstream rows from non-retryable HTTP 501 failures', async () => {
  const malformedMock = serve([
    { STATION: 'WRONG000001', DATE: '2024-11-19T18:00:00', REPORT_TYPE: 'FM-15' },
  ]);
  const malformed = await contractFailure(hourly, baseInput);
  expect(malformedMock).toHaveBeenCalledTimes(1);
  expect(malformed.data).toMatchObject({ reason: 'service_unavailable', retryable: false });
  expect(malformed.text).toContain('malformed');

  const http501Mock = serve({}, 501);
  const http501 = await contractFailure(hourly, baseInput);
  expect(http501Mock).toHaveBeenCalledTimes(1);
  expect(http501.data).toMatchObject({ reason: 'service_unavailable', retryable: false });
  expect(http501.message).toContain('HTTP 501');
  expect(http501.data.recovery?.hint).toContain('noaa_climate_get_daily_summaries');
  expect(http501.text).not.toContain('malformed');
});

it('forwards numeric Retry-After on HTTP 429 rate_limited responses', async () => {
  vi.useFakeTimers();
  const mock = serve({}, 429, { 'Retry-After': '2' });
  const pending = contractFailure(hourly, baseInput);
  await vi.advanceTimersByTimeAsync(15_000);
  const failure = await pending;
  expect(mock).toHaveBeenCalledTimes(4);
  expect(failure.code).toBe(JsonRpcErrorCode.RateLimited);
  expect(failure.data.reason).toBe('rate_limited');
  expect(failure.data.retryAfter).toBe(2);
});

it('cancels a pending request without retries', async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const mock = vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        started.resolve();
      }),
  );
  vi.stubGlobal('fetch', mock);
  const pending = contractFailure(hourly, baseInput, { context: { signal: controller.signal } });
  await started.promise;
  controller.abort();
  const failure = await pending;
  expect(failure.code).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(mock).toHaveBeenCalledTimes(1);
});

it('exposes all 17 datatypes and preserves metric/standard decorations end to end', async () => {
  serve(SEATAC_PAIR_METRIC_JSON);
  const all17 = await call({
    stationId: 'USW00024233',
    startDate: '2024-11-19',
    endDate: '2024-11-20',
    datatypeId: [...HourlyDatatype.options],
    units: 'metric',
  });
  expect(all17.data.results).toHaveLength(4);
  expect(all17.data.results[0]?.HourlySkyConditions).toBe('SCT:04 4.27 OVC:08 6.10');
  expect(all17.data.results[3]?.HourlyPressureTendency).toEqual({ value: 9 });

  serve(SEATAC_METRIC_DECORATIONS_JSON);
  const metDec = await call({
    stationId: 'USW00024233',
    startDate: '2024-12-10',
    endDate: '2024-12-28',
    units: 'metric',
  });
  expect(metDec.data.results[2]?.HourlyVisibility).toEqual({
    value: 0.805,
    raw: '0.805V',
    variable: true,
  });

  serve(SEATAC_STANDARD_DECORATIONS_JSON);
  const stdDec = await call({
    stationId: 'USW00024233',
    startDate: '2024-01-01',
    endDate: '2024-12-31',
    units: 'standard',
  });
  expect(stdDec.data.results[2]?.HourlyVisibility).toEqual({
    value: 0.5,
    raw: '0.50V',
    variable: true,
  });
  expect(stdDec.wire).toMatchObject({ notice: expect.stringContaining('2 erroneous') });
});

it('scales linearly over stationId and date inputs', () => {
  for (const shape of [
    (n: number) => `${' '.repeat(n)}!`,
    (n: number) => `${'2024-11-19T'.repeat(Math.ceil(n / 11)).slice(0, n)}!`,
    (n: number) => `${'1'.repeat(n)}\n`,
  ]) {
    expectLinearCpu(
      (value) => {
        hourly.input.safeParse({
          ...baseInput,
          stationId: value,
          startDate: value,
          endDate: value,
        });
      },
      shape,
      80_000,
    );
  }
});
