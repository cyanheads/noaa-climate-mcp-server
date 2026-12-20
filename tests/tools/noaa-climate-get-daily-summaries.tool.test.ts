/**
 * @fileoverview Daily summaries on the wire, including real NCEI error routing.
 * @module tests/tools/noaa-climate-get-daily-summaries.tool.test
 */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { noaaClimateGetDailySummaries as daily } from '@/mcp-server/tools/definitions/noaa-climate-get-daily-summaries.tool.js';
import { contractFailure } from '../helpers/contract-failure.js';
import { expectLinearCpu } from '../helpers/linear-cpu.js';

const codes = ['TMAX', 'TMIN', 'PRCP', 'SNOW', 'SNWD', 'AWND'] as const;
const input = {
  stationId: 'USW00014732',
  datatypeId: [...codes],
  startDate: '2021-02-01',
  endDate: '2021-02-28',
};
const row = { STATION: input.stationId, DATE: input.startDate };
function serve(body: unknown, status = 200) {
  const fetchMock = vi.fn(async (_url: string) =>
    typeof body === 'string' ? new Response(body, { status }) : Response.json(body, { status }),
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
  const result = await runToolContract(daily, { ...input, ...args });
  const text = result.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
  expect(result.isError, text).not.toBe(true);
  const data = daily.output.parse(result.structuredContent);
  expect(text).toContain(JSON.stringify(data));
  return { data, text, wire: result.structuredContent };
}

it.each([
  [
    'native',
    ['   17', '  -38', '  218', '  297', '  100', '  116'],
    ['tenths °C', 'tenths °C', 'tenths mm', 'mm', 'mm', 'tenths m/s'],
    [17, -38, 218, 297, 100, 116],
  ],
  [
    'metric',
    ['1.7', '-3.8', '21.8', '297.0', '100.0', '11.6'],
    ['°C', '°C', 'mm', 'mm', 'mm', 'm/s'],
    [1.7, -3.8, 21.8, 297, 100, 11.6],
  ],
  [
    'standard',
    ['35', '25', '0.86', '11.7', '3.9', '25.95'],
    ['°F', '°F', 'in', 'in', 'in', 'mph'],
    [35, 25, 0.86, 11.7, 3.9, 25.95],
  ],
] as const)(
  'uses verified %s scales for six elements, New York 2021-02-01',
  async (units, cells, labels, values) => {
    const mock = serve([
      {
        ...row,
        ...Object.fromEntries(codes.map((code, i) => [code, cells[i]])),
        SNOW_ATTRIBUTES: ',,W,2400',
      },
    ]);
    const { data, wire } = await call({
      stationId: ' ghcnd:usw00014732 ',
      datatypeId: [...codes, 'PRCP'],
      ...(units !== 'native' && { units }),
    });
    const params = new URL(String(mock.mock.calls[0]?.[0])).searchParams;
    expect(Object.fromEntries(params)).toEqual({
      dataset: 'daily-summaries',
      stations: input.stationId,
      startDate: input.startDate,
      endDate: input.endDate,
      format: 'json',
      dataTypes: 'TMAX,TMIN,PRCP,SNOW,SNWD,AWND',
      includeAttributes: 'true',
      ...(units !== 'native' && { units }),
    });
    expect(wire).toMatchObject({
      limit: 25,
      offset: 0,
      units,
      totalCount: 1,
      hasMore: false,
      notice: expect.stringContaining('Normalized station ID'),
    });
    expect(Object.values(data.unitLabels)).toEqual(labels);
    expect(
      Object.values(data.results[0] ?? {}).map((v) => (typeof v === 'string' ? v : v?.value)),
    ).toEqual(['2021-02-01', ...values]);
    expect(data.results[0]?.SNOW).toMatchObject({
      attributes: ',,W,2400',
      flags: { measurement: '', quality: '', source: 'W', observationTime: '2400' },
    });
  },
);

it('walks sorted dates without canvas and limits QC counts to each page', async () => {
  const stationId = 'US10sher026';
  serve(
    ['05', '04', '03', '02', '01'].map((d, i) => ({
      STATION: stationId,
      DATE: `2021-02-${d}`,
      PRCP: '0',
      PRCP_ATTRIBUTES: i === 2 ? 'T,X,N,0600' : 'T,,N,',
      TMAX: ' ',
      TMIN: '-9999',
    })),
  );
  for (const [offset, dates, nextOffset] of [
    [0, ['01', '02'], 2],
    [2, ['03', '04'], 4],
    [4, ['05'], undefined],
    [5, [], undefined],
  ] as const) {
    const { data, text, wire } = await call({ stationId, limit: 2, offset });
    expect(wire).toMatchObject({
      stationId,
      offset,
      totalCount: 5,
      hasMore: nextOffset !== undefined,
    });
    expect(data.nextOffset).toBe(nextOffset);
    expect(data.canvas_id).toBeUndefined();
    expect(data.results).toEqual(
      dates.map((d) => ({
        date: `2021-02-${d}`,
        PRCP: {
          value: 0,
          attributes: d === '03' ? 'T,X,N,0600' : 'T,,N,',
          flags: {
            measurement: 'T',
            quality: d === '03' ? 'X' : '',
            source: 'N',
            observationTime: d === '03' ? '0600' : '',
          },
        },
      })),
    );
    expect(text.includes('failed a GHCND')).toBe(offset === 2);
    if (offset === 2)
      expect(wire).toMatchObject({ notice: expect.stringContaining('1 observation') });
    if (offset === 5) {
      expect(wire).toMatchObject({ exhausted: true });
      expect(text).toContain('Reset offset');
    }
  }
});

it('distinguishes an empty series from exhaustion and composes clamp guidance', async () => {
  serve([]);
  const { wire, text } = await call({ offset: 2, limit: 1001 });
  expect(wire).toMatchObject({
    limit: 1000,
    totalCount: 0,
    results: [],
    notice: expect.stringContaining('clamped to 1000'),
  });
  expect(wire).not.toHaveProperty('exhausted');
  expect(text).toContain('No daily summaries');
  expect(text).toContain('clamped to 1000');
});

it.each([
  { stationId: 'COOP:454769' },
  { datatypeId: [] },
  { datatypeId: ['BAD'] },
  { startDate: '2021-02-29' },
  { endDate: '2021-02-30' },
  { offset: -1 },
  { limit: 0 },
  { units: 'native' },
])('rejects %j before fetching', async (args) => {
  const mock = serve([]);
  const failure = await contractFailure(daily, { ...input, ...args });
  expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
  expect(failure.text).toContain(Object.keys(args)[0]);
  expect(mock).not.toHaveBeenCalled();
});

it('catches reversed dates before NCEI', async () => {
  const mock = serve([]);
  const failure = await contractFailure(daily, { ...input, startDate: '2021-03-01' });
  expect(failure.data.reason).toBe('validation_error');
  expect(failure.text).toContain('startDate on or before endDate');
  expect(mock).not.toHaveBeenCalled();
});

it.each([
  [{}],
  [row, row],
  [{ ...row, STATION: 'OTHER' }],
  [{ ...row, DATE: '2021-01-31' }],
  [{ ...row, DATE: '2021-03-01' }],
  [{ ...row, DATE: '2021-02-29' }],
  [{ ...row, PRCP: '?' }],
  [{ ...row, PRCP: 1 }],
])('refuses malformed daily data %j without retry', async (...rows) => {
  const mock = serve(rows);
  const failure = await contractFailure(daily, input);
  expect(mock).toHaveBeenCalledTimes(1);
  expect(failure.data).toMatchObject({ reason: 'service_unavailable', retryable: false });
  expect(failure.text).toContain('malformed');
});

it.each([
  [200, '<html>maintenance</html>', 'service_unavailable', 'HTML page', 4],
  [503, {}, 'service_unavailable', 'HTTP 503', 4],
  [400, { errors: [{ message: 'Unsupported date.' }] }, 'validation_error', 'Unsupported date.', 1],
  [429, {}, 'rate_limited', 'HTTP 429', 4],
  [504, {}, undefined, 'HTTP 504', 4],
] as const)(
  'routes HTTP %i through the retry loop',
  async (status, body, reason, phrase, attempts) => {
    vi.useFakeTimers();
    const mock = serve(body, status);
    const pending = contractFailure(daily, input);
    await vi.advanceTimersByTimeAsync(10000);
    const failure = await pending;
    expect(mock).toHaveBeenCalledTimes(attempts);
    expect(failure.data.reason).toBe(reason);
    expect(failure.message).toContain(phrase);
    expect(failure.text).toContain(phrase);
    if (reason) expect(failure.text).toContain(failure.data.recovery?.hint);
    else expect(failure.code).toBe(JsonRpcErrorCode.Timeout);
  },
);
it('distinguishes nonretryable HTTP failures from malformed observations', async () => {
  const mock = serve({}, 501);
  const failure = await contractFailure(daily, input);
  expect(mock).toHaveBeenCalledTimes(1);
  expect(failure.data).toMatchObject({ reason: 'service_unavailable', retryable: false });
  expect(failure.message).toContain('HTTP 501');
  expect(failure.data.recovery?.hint).toContain('noaa_climate_fetch_data');
  expect(failure.data.recovery?.hint).toContain('CDO token');
  expect(failure.text).toContain(failure.data.recovery?.hint);
  expect(failure.text).not.toContain('malformed');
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
  const pending = contractFailure(daily, input, { context: { signal: controller.signal } });
  await started.promise;
  controller.abort();
  const failure = await pending;
  expect(failure.code).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(failure.text).toContain('was aborted');
  expect(mock).toHaveBeenCalledTimes(1);
});
it('scales linearly over station and date inputs', () => {
  for (const shape of [
    (n: number) => `${' '.repeat(n)}!`,
    (n: number) => `${'1'.repeat(n)}\n`,
    (n: number) => '1\n'.repeat(n / 2),
  ]) {
    expectLinearCpu(
      (value) => {
        daily.input.safeParse({ ...input, stationId: value, startDate: value });
      },
      shape,
      80000,
    );
  }
});
