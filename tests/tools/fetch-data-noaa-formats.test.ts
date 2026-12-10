/** @fileoverview NOAA CDO formats through the observation tool's public response contract. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noaaClimateFetchData } from '@/mcp-server/tools/definitions/noaa-climate-fetch-data.tool.js';
import { initCdoService } from '@/services/cdo/cdo-service.js';
import { contractFailure } from '../helpers/contract-failure.js';

vi.mock('@/config/server-config.js', () => ({
  getServerConfig: vi.fn().mockReturnValue({ token: 'test-token-1234' }),
  getPaginationConfig: vi.fn().mockReturnValue({ clampLimits: true }),
}));

const INPUT = {
  datasetId: 'NORMAL_ANN',
  stationId: ['GHCND:USW00014922'],
  startDate: '2010-01-01',
  endDate: '2010-01-01',
  units: 'metric' as const,
  limit: 1000,
};
const XML_MESSAGE = 'An unexpected error occured while servicing your request.';
const XML_FAULT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><response><statusCode>500</statusCode><userMessage>${XML_MESSAGE}</userMessage><developerMessage>${XML_MESSAGE}</developerMessage></response>`;

function row(datatype: string, value: number, attributes: string) {
  return { date: '2010-01-01T00:00:00', station: 'GHCND:USW00014922', datatype, value, attributes };
}

function respondWithRows(results: ReturnType<typeof row>[]) {
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({
      results,
      metadata: { resultset: { count: results.length, offset: 1, limit: 25 } },
    }),
  );
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
  initCdoService();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function unavailable(input: Record<string, unknown>, status = 500, body = XML_FAULT) {
  vi.useFakeTimers();
  vi.mocked(fetch).mockImplementation(async () => new Response(body, { status }));
  const failure = contractFailure(noaaClimateFetchData, input);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(fetch).toHaveBeenCalledTimes(4);
  return failure;
}

describe('CDO observation format controls', () => {
  it('passes through a successful unfiltered NORMAL_ANN metric page', async () => {
    respondWithRows([row('ANN-PRCP-NORMAL', 777.49, 'C')]);
    const result = await runToolContract(noaaClimateFetchData, { ...INPUT, limit: 25 });
    expect(result.structuredContent).toMatchObject({
      results: [{ value: 777.49, attributes: 'C' }],
    });
    expect(JSON.stringify(result.content)).toContain('777.49');
    expect(new URL(vi.mocked(fetch).mock.calls[0]![0] as URL).searchParams.get('units')).toBe(
      'metric',
    );
  });

  it.each([
    [{ ...INPUT, datatypeId: ['ANN-PRCP-NORMAL'] }, 500, XML_FAULT],
    [{ ...INPUT, datasetId: 'NORMAL_DLY' }, 500, XML_FAULT],
    [INPUT, 502, XML_FAULT],
    [INPUT, 500, '<html><title>Internal Server Error</title></html>'],
  ])('gives ordinary recovery for another upstream 5xx case', async (input, status, body) => {
    const failure = await unavailable(input, status, body);
    expect(failure.data).toMatchObject({
      reason: 'service_unavailable',
      retryable: true,
      recovery: { hint: 'Wait a moment and retry; NOAA CDO may be temporarily unavailable.' },
    });
    expect(failure.text).toContain(failure.data.recovery?.hint);
  });
});

it('suggests alternatives for the captured unfiltered NORMAL_ANN metric failure', async () => {
  const failure = await unavailable(INPUT);
  expect(failure.data).toMatchObject({ reason: 'service_unavailable', retryable: true });
  const hint = failure.data.recovery?.hint;
  expect(hint).toContain(
    'NOAA CDO has returned this HTTP 500 for unfiltered NORMAL_ANN requests with units=metric.',
  );
  expect(hint).toContain('omit units');
  expect(hint).toContain('units=standard');
  expect(hint).toContain('datatypeId');
  expect(failure.text).toContain(hint);
});

it('lets a gateway timeout keep its own code without the metric recovery hint', async () => {
  vi.useFakeTimers();
  vi.mocked(fetch).mockImplementation(async () => new Response(XML_FAULT, { status: 504 }));
  const failure = contractFailure(noaaClimateFetchData, INPUT);
  await vi.advanceTimersByTimeAsync(30_000);
  expect((await failure).text).not.toContain('omit units');
  expect((await failure).data.reason).not.toBe('service_unavailable');
});

describe('legacy normals guidance', () => {
  it('limits datatype guidance to the returned page, including when an offset probe sees the datatype', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({}));
    respondWithRows([row('DJF-PRCP-NORMAL', 283, 'C')]);
    const result = await runToolContract(noaaClimateFetchData, { ...INPUT, offset: 1 });
    expect(result.structuredContent).toMatchObject({ results: [], totalCount: 1, exhausted: true });
    expect(fetch).toHaveBeenCalledTimes(2);
    const { notice } = result.structuredContent as { notice: string };
    expect(notice).toContain('past the end');
    expect(notice).not.toContain('DJF-PRCP-NORMAL');
    expect(JSON.stringify(result.content)).toContain(notice);
  });

  it('keeps baseline and raw-unit guidance on a true empty page', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({}));
    const result = await runToolContract(noaaClimateFetchData, { ...INPUT, units: undefined });
    expect(result.structuredContent).toMatchObject({ results: [], totalCount: 0 });
    expect(fetch).toHaveBeenCalledTimes(1);
    const { notice } = result.structuredContent as { notice: string };
    expect(notice).toContain('superseded 1981–2010');
    expect(notice).toContain('Units omitted');
    expect(notice).toContain('No observation records found');
    expect(notice).not.toContain('DJF-PRCP-NORMAL');
  });

  it('validates reversed dates without reaching CDO', async () => {
    const failure = await contractFailure(noaaClimateFetchData, {
      ...INPUT,
      endDate: '2009-12-31',
    });
    expect(failure.data.reason).toBe('validation_error');
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    [undefined, 283, 366, 1259],
    ['standard', 283, 366, 12.59],
    ['metric', 283, 366, 319.79],
  ] as const)(
    'describes the two annual exceptions with units %s',
    async (units, winter, days, summer) => {
      respondWithRows([
        row('DJF-PRCP-NORMAL', winter, 'C'),
        row('ANN-PRCP-AVGNDS-GE001HI', days, 'C'),
        row('ANN-PRCP-AVGNDS-GE010HI', 618, 'C'),
        row('ANN-PRCP-AVGNDS-GE050HI', 185, 'C'),
        row('ANN-PRCP-AVGNDS-GE100HI', 60, 'C'),
        row('DJF-PRCP-AVGNDS-GE100HI', 1, 'C'),
        row('DJF-PRCP-AVGNDS-GE050HI', units === undefined ? 8 : 0.8, 'C'),
        row('JJA-PRCP-NORMAL', summer, 'C'),
      ]);
      const result = await runToolContract(noaaClimateFetchData, { ...INPUT, units });
      const data = result.structuredContent as { results: unknown[]; notice: string };
      expect(data.results[0]).toMatchObject({ value: winter });
      expect(data.results[1]).toMatchObject({ value: days });
      expect(data.results.at(-1)).toMatchObject({ value: summer });
      const { notice } = data;
      expect(notice).toContain('DJF-PRCP-NORMAL');
      expect(notice).toContain('hundredths of an inch');
      expect(notice).toContain('ANN-PRCP-AVGNDS-GE001HI');
      expect(notice).toContain('ANN-PRCP-AVGNDS-GE010HI');
      expect(notice).toContain('ANN-PRCP-AVGNDS-GE050HI');
      expect(notice).toContain('ANN-PRCP-AVGNDS-GE100HI');
      expect(notice).toContain('DJF-PRCP-AVGNDS-GE100HI');
      expect(notice).toContain('tenths of a day');
      expect(notice).not.toContain('DJF-PRCP-AVGNDS-GE050HI');
      expect(notice).not.toContain('JJA-PRCP-NORMAL');
      expect(JSON.stringify(result.content)).toContain(notice);
    },
  );

  it.each([
    [undefined, -666],
    ['standard', -6.66],
    ['metric', -16.92],
  ] as const)('recognizes the daily percentile code with units %s', async (units, value) => {
    const records = [
      row('DLY-PRCP-25PCTL', value, '6'),
      row('DLY-PRCP-50PCTL', value, '6'),
      row('DLY-PRCP-75PCTL', value, '6'),
      row('DLY-TAVG-NORMAL', value, '6'),
      row('DLY-PRCP-25PCTL', 0.12, 'C'),
    ];
    respondWithRows(records);
    const result = await runToolContract(noaaClimateFetchData, {
      ...INPUT,
      datasetId: 'NORMAL_DLY',
      units,
    });
    const data = result.structuredContent as { results: unknown[]; notice: string };
    expect(data.results).toEqual(records);
    const { notice } = data;
    expect(notice).toContain('-6666 (parameter undefined: too few occurrences to compute)');
    expect(notice).toContain('DLY-PRCP-25PCTL');
    expect(notice).toContain('DLY-PRCP-50PCTL');
    expect(notice).toContain('DLY-PRCP-75PCTL');
    expect(notice).not.toContain('DLY-TAVG-NORMAL');
    expect(JSON.stringify(result.content)).toContain(notice);
  });

  it('describes both daily accumulations only in metric and composes clamp guidance', async () => {
    for (const [units, mtd, ytd] of [
      ['metric', 3.4, 67.54],
      ['standard', 1.34, 26.59],
    ] as const) {
      respondWithRows([row('MTD-PRCP-NORMAL', mtd, 'C'), row('YTD-PRCP-NORMAL', ytd, 'C')]);
      const result = await runToolContract(noaaClimateFetchData, {
        ...INPUT,
        datasetId: 'NORMAL_DLY',
        limit: 1001,
        units,
      });
      expect(result.structuredContent).toMatchObject({ results: [{ value: mtd }, { value: ytd }] });
      const { notice } = result.structuredContent as { notice: string };
      expect(notice).toContain('1000');
      expect(notice).toContain('superseded 1981–2010');
      if (units === 'metric') {
        expect(notice).toContain('MTD-PRCP-NORMAL, YTD-PRCP-NORMAL');
        expect(notice).toContain('centimeters');
      } else {
        expect(notice).not.toContain('centimeters');
      }
      expect(JSON.stringify(result.content)).toContain(notice);
    }
  });
});

describe('summary observation flags', () => {
  it.each([
    ['GSOM', 'PRCP', '3,,,W', { daysMissing: 3, source: 'W' }],
    ['GSOM', 'TAVG', ',W', { source: 'W' }],
    ['GSOM', 'EMXP', '3,,W,11,', { daysMissing: 3, source: 'W', dayOfOccurrence: '11' }],
    ['GSOM', 'EMSN', '1,,0,07,', { daysMissing: 1, source: '0', dayOfOccurrence: '07' }],
    ['GSOM', 'EMSD', '1,,0,30,+', { daysMissing: 1, source: '0', dayOfOccurrence: '30' }],
    ['GSOM', 'EMXT', ',W,01,', { source: 'W', dayOfOccurrence: '01' }],
    ['GSOY', 'TMAX', 'W', { source: 'W' }],
    ['GSOY', 'SNOW', 'T,0', { source: '0' }],
    ['GSOY', 'EMXT', 'W,0628, ', { source: 'W', dayOfOccurrence: '0628' }],
    ['GSOY', 'EMSD', 'T,0,1231,+', { source: '0', dayOfOccurrence: '1231' }],
    ['GSOM', 'EMNT', ',W', { source: 'W' }],
  ])('decodes %s %s attributes %j', async (datasetId, datatype, attributes, flags) => {
    respondWithRows([row(datatype, 0, attributes)]);
    const result = await runToolContract(noaaClimateFetchData, { ...INPUT, datasetId });
    const data = result.structuredContent as { results: unknown[] };
    expect(data.results).toEqual([expect.objectContaining({ attributes, value: 0, flags })]);
    const text = result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
    expect(text).toContain(attributes);
    for (const key of Object.keys(flags)) expect(text).toContain(key);
    expect(text).not.toContain('failed a GHCND quality check');
  });

  it.each([
    ['PRCP', ''],
    ['EMXP', ' , , , , '],
    ['EMXP', 'T'],
    ['AWND', ',W'],
  ])('keeps %s attributes %j without inventing flags', async (datatype, attributes) => {
    respondWithRows([row(datatype, 0, attributes)]);
    const result = await runToolContract(noaaClimateFetchData, { ...INPUT, datasetId: 'GSOM' });
    const data = result.structuredContent as { results: unknown[] };
    expect(data.results).toEqual([row(datatype, 0, attributes)]);
  });
});
