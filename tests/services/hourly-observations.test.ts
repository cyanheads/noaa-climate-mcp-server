/**
 * @fileoverview Unit and characterization tests for `access-data.ts` opt-in
 * empty-body handling and `hourly-observations.ts` LCDv2 fetching, parsing,
 * sorting, validation, and retry/cancellation routing.
 * @module tests/services/hourly-observations.test
 */
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_DATA_URL, fetchAccessRows } from '@/services/access-data.js';
import {
  DEFAULT_HOURLY_DATATYPES,
  HourlyDatatype,
  hourlyEndBound,
  hourlyObservations,
  hourlyStartBound,
  parseHourlyCell,
} from '@/services/hourly-observations.js';
import {
  CENTRAL_PARK_PIPE_WX_JSON,
  DENVER_WINTER_JSON,
  REVERSED_DATES_400_JSON,
  SEATAC_1962_SAO_JSON,
  SEATAC_DST_FALLBACK_JSON,
  SEATAC_METRIC_DECORATIONS_JSON,
  SEATAC_PAIR_METRIC_JSON,
  SEATAC_PAIR_STANDARD_JSON,
  SEATAC_STANDARD_DECORATIONS_JSON,
  seatacFullYearRows,
  TOKYO_INTL_JSON,
} from '../fixtures/hourly-observations.js';
import { expectLinearCpu } from '../helpers/linear-cpu.js';

/** `withRetry`'s default `maxRetries: 3` plus the first attempt. */
const TOTAL_ATTEMPTS = 4;

/** Past the summed 1 s + 2 s + 4 s backoff (each at most +25% jitter). */
const BACKOFF_WINDOW_MS = 10_000;

function serveText(body: string, status = 200, contentType = 'application/json;charset=utf-8') {
  const fetchMock = vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(body, { status, headers: { 'Content-Type': contentType } }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function rejection(run: () => Promise<unknown>, advanceMs = 0): Promise<McpError> {
  const settled = run().then(
    () => undefined,
    (error: unknown) => error,
  );
  if (advanceMs > 0) await vi.advanceTimersByTimeAsync(advanceMs);
  const error = await settled;
  if (error instanceof McpError) return error;
  throw new Error(`Expected an McpError, got: ${String(error)}`);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('fetchAccessRows — strict vs opt-in allowEmptyBody', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it.each([
    ['normals', ''],
    ['normals', '   \n\t  '],
    ['daily-summaries', ''],
    ['daily-summaries', '   '],
    ['hourly-observations', ''],
  ] as const)(
    'rejects empty/whitespace HTTP 200 body for %s (%j) when allowEmptyBody is omitted',
    async (product, body) => {
      const fetchMock = serveText(body, 200);
      const error = await rejection(
        () =>
          fetchAccessRows(`${ACCESS_DATA_URL}?dataset=${product}`, product, createMockContext()),
        BACKOFF_WINDOW_MS,
      );
      expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
      expect(error.message).toContain('not a JSON array of rows');
      expect(error.data?.retryable).not.toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(TOTAL_ATTEMPTS);
    },
  );

  it.each(['', '   \n\t  '])(
    'returns [] on 1 attempt for hourly-observations when allowEmptyBody is true (%j)',
    async (body) => {
      const fetchMock = serveText(body, 200);
      const rows = await fetchAccessRows(
        `${ACCESS_DATA_URL}?dataset=local-climatological-data-v2`,
        'hourly-observations',
        createMockContext(),
        { allowEmptyBody: true },
      );
      expect(rows).toEqual([]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it('still rejects HTML, non-JSON text, and non-array JSON even with allowEmptyBody: true', async () => {
    const htmlMock = serveText('<html><title>Maintenance</title></html>', 200, 'text/html');
    const htmlErr = await rejection(
      () =>
        fetchAccessRows(ACCESS_DATA_URL, 'hourly-observations', createMockContext(), {
          allowEmptyBody: true,
        }),
      BACKOFF_WINDOW_MS,
    );
    expect(htmlErr.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(htmlErr.message).toContain('HTML page');
    expect(htmlMock).toHaveBeenCalledTimes(TOTAL_ATTEMPTS);

    const textMock = serveText('Service temporarily unavailable', 200, 'text/plain');
    const textErr = await rejection(
      () =>
        fetchAccessRows(ACCESS_DATA_URL, 'hourly-observations', createMockContext(), {
          allowEmptyBody: true,
        }),
      BACKOFF_WINDOW_MS,
    );
    expect(textErr.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(textMock).toHaveBeenCalledTimes(TOTAL_ATTEMPTS);

    const objMock = serveText('{"error":"unexpected"}', 200);
    const objErr = await rejection(
      () =>
        fetchAccessRows(ACCESS_DATA_URL, 'hourly-observations', createMockContext(), {
          allowEmptyBody: true,
        }),
      BACKOFF_WINDOW_MS,
    );
    expect(objErr.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(objErr.data?.retryable).toBe(false);
    expect(objMock).toHaveBeenCalledTimes(1);
  });
});

describe('parseHourlyCell', () => {
  it.each([
    ['', undefined],
    ['   \t ', undefined],
    ['47', { value: 47 }],
    ['-16', { value: -16 }],
    ['0.00', { value: 0 }],
    ['-0.00', { value: 0 }],
    ['-0.15', { value: -0.15 }],
    ['158.0', { value: 158 }],
    ['+0.05', { value: 0.05 }],
    ['.5', { value: 0.5 }],
    ['T', { raw: 'T', trace: true }],
    ['Ts', { raw: 'Ts', trace: true, suspect: true }],
    ['*', { raw: '*', erroneous: true }],
    ['*s', { raw: '*s', erroneous: true, suspect: true }],
    ['VRB', { raw: 'VRB', variable: true }],
    ['VRBs', { raw: 'VRBs', variable: true, suspect: true }],
    ['0.50V', { value: 0.5, raw: '0.50V', variable: true }],
    ['0.805V', { value: 0.805, raw: '0.805V', variable: true }],
    ['2.816V', { value: 2.816, raw: '2.816V', variable: true }],
    ['12.3s', { value: 12.3, raw: '12.3s', suspect: true }],
    ['-4.5s', { value: -4.5, raw: '-4.5s', suspect: true }],
    ['0.50Vs', { value: 0.5, raw: '0.50Vs', variable: true, suspect: true }],
    ['0.50sV', { value: 0.5, raw: '0.50sV', variable: true, suspect: true }],
    [' 0.50V ', { value: 0.5, raw: '0.50V', variable: true }],
    ['M', { raw: 'M' }],
    ['N/A', { raw: 'N/A' }],
    ['TV', { raw: 'TV' }],
    ['s', { raw: 's' }],
    ['V', { raw: 'V' }],
    ['Vs', { raw: 'Vs' }],
    ['12.3ss', { raw: '12.3ss' }],
    ['12.3VV', { raw: '12.3VV' }],
    ['0x10', { raw: '0x10' }],
    ['1e5', { raw: '1e5' }],
  ] as const)('parses %j -> %j', (input, expected) => {
    const parsed = parseHourlyCell(input);
    expect(parsed).toEqual(expected);
    if (expected && !('value' in expected)) {
      expect(parsed).not.toHaveProperty('value');
    }
  });

  it('retains raw without value on numeric overflow and runs in linear CPU time', () => {
    const huge = '9'.repeat(400);
    expect(parseHourlyCell(huge)).toEqual({ raw: huge });
    expectLinearCpu(
      (value) => {
        parseHourlyCell(value);
      },
      (n) => `${'9'.repeat(n)}Vs`,
      80_000,
    );
  });
});

describe('hourlyObservations — requests, parsing, sorting, validation', () => {
  it('sends one keyless LCDv2 request with explicit units and omits includeAttributes', async () => {
    const fetchMock = serveText(SEATAC_PAIR_METRIC_JSON);
    const result = await hourlyObservations(
      {
        stationId: 'USW00024233',
        startDate: '2024-11-19',
        endDate: '2024-11-20',
        datatypeId: HourlyDatatype.options,
        units: 'metric',
      },
      createMockContext(),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(`${url.origin}${url.pathname}`).toBe(ACCESS_DATA_URL);
    expect(url.searchParams.has('includeAttributes')).toBe(false);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      dataset: 'local-climatological-data-v2',
      stations: 'USW00024233',
      dataTypes: HourlyDatatype.options.join(','),
      startDate: '2024-11-19',
      endDate: '2024-11-20',
      units: 'metric',
      format: 'json',
    });

    // Drops SOD, keeps FM-15, FM-12, FM-16, and second FM-12 with tendency=9.
    expect(result.records).toHaveLength(4);
    expect(result.records.map((r) => `${r.date} ${r.reportType}`)).toEqual([
      '2024-11-19T00:53:00 FM-15',
      '2024-11-19T01:00:00 FM-12',
      '2024-11-19T01:08:00 FM-16',
      '2024-11-20T04:00:00 FM-12',
    ]);
    expect(result.records[0]?.cells.HourlyDryBulbTemperature).toEqual({ value: 3.3 });
    expect(result.records[0]?.cells.HourlyVisibility).toEqual({ value: 9.656 });
    expect(result.records[0]?.cells.HourlySeaLevelPressure).toEqual({ value: 1014.5 });
    expect(result.records[0]?.rawCells.HourlyPrecipitation).toBe('2.0');
    expect(result.records[0]?.text.HourlySkyConditions).toBe('SCT:04 4.27 OVC:08 6.10');
    expect(result.records[0]?.text.HourlyPresentWeatherType).toBe('-RA:02 BR:1 |RA BR |RA');
    expect(result.records[0]?.text.REM).toContain('METAR KSEA 190853Z');
    expect(result.records[3]?.cells.HourlyPressureTendency).toEqual({ value: 9 });
    expect(result.unitLabels).toEqual({
      HourlyDryBulbTemperature: '°C',
      HourlyDewPointTemperature: '°C',
      HourlyRelativeHumidity: '%',
      HourlyWindSpeed: 'm/s',
      HourlyWindGustSpeed: 'm/s',
      HourlyWindDirection: '°',
      HourlyVisibility: 'km',
      HourlyPrecipitation: 'mm',
      HourlyWetBulbTemperature: '°C',
      HourlyStationPressure: 'hPa',
      HourlySeaLevelPressure: 'hPa',
      HourlyAltimeterSetting: 'hPa',
      HourlyPressureChange: 'hPa',
      HourlyPressureTendency: 'WMO 0–8 (9 missing)',
      HourlySkyConditions: '100 m (cloud base)',
    });
    expect(result.unitLabels).not.toHaveProperty('HourlyPresentWeatherType');
    expect(result.unitLabels).not.toHaveProperty('REM');
  });

  it('verifies standard unit labels and conversions across all 17 datatypes', async () => {
    serveText(SEATAC_PAIR_STANDARD_JSON);
    const result = await hourlyObservations(
      {
        stationId: 'USW00024233',
        startDate: '2024-11-19',
        endDate: '2024-11-20',
        datatypeId: HourlyDatatype.options,
        units: 'standard',
      },
      createMockContext(),
    );
    expect(result.units).toBe('standard');
    expect(result.records[0]?.cells.HourlyDryBulbTemperature).toEqual({ value: 38 });
    expect(result.records[0]?.cells.HourlyWindSpeed).toEqual({ value: 10 });
    expect(result.records[0]?.cells.HourlyVisibility).toEqual({ value: 6 });
    expect(result.records[0]?.cells.HourlyPrecipitation).toEqual({ value: 0.08 });
    expect(result.records[0]?.cells.HourlySeaLevelPressure).toEqual({ value: 29.96 });
    expect(result.records[0]?.text.HourlySkyConditions).toBe('SCT:04 14 OVC:08 20');
    expect(result.unitLabels).toEqual({
      HourlyDryBulbTemperature: '°F',
      HourlyDewPointTemperature: '°F',
      HourlyRelativeHumidity: '%',
      HourlyWindSpeed: 'mph',
      HourlyWindGustSpeed: 'mph',
      HourlyWindDirection: '°',
      HourlyVisibility: 'mi',
      HourlyPrecipitation: 'in',
      HourlyWetBulbTemperature: '°F',
      HourlyStationPressure: 'inHg',
      HourlySeaLevelPressure: 'inHg',
      HourlyAltimeterSetting: 'inHg',
      HourlyPressureChange: 'inHg',
      HourlyPressureTendency: 'WMO 0–8 (9 missing)',
      HourlySkyConditions: '100 ft (cloud base)',
    });
  });

  it('drops both SOD and SOM rows and preserves negative temperatures (Denver Jan 2024)', async () => {
    serveText(DENVER_WINTER_JSON);
    const result = await hourlyObservations(
      {
        stationId: 'USW00003017',
        startDate: '2024-01-01',
        endDate: '2024-01-31',
        datatypeId: [
          'HourlyDryBulbTemperature',
          'HourlyDewPointTemperature',
          'HourlyPrecipitation',
          'HourlyStationPressure',
        ],
        units: 'standard',
      },
      createMockContext(),
    );
    expect(result.records).toHaveLength(2);
    expect(result.records[0]).toMatchObject({
      date: '2024-01-08T00:40:00',
      reportType: 'FM-16',
      cells: {
        HourlyDryBulbTemperature: { value: 24 },
        HourlyPrecipitation: { raw: 'T', trace: true },
      },
    });
    expect(result.records[1]).toMatchObject({
      date: '2024-01-15T23:53:00',
      reportType: 'FM-15',
      cells: {
        HourlyDryBulbTemperature: { value: -16 },
        HourlyDewPointTemperature: { value: -25 },
        HourlyStationPressure: { value: 24.59 },
      },
    });
  });

  it('preserves historical SAO rows, drops co-timestamped SOD, and parses decimal wind/RH (1962)', async () => {
    serveText(SEATAC_1962_SAO_JSON);
    const result = await hourlyObservations(
      {
        stationId: 'USW00024233',
        startDate: '1962-10-12',
        endDate: '1962-10-12',
        datatypeId: ['HourlyDryBulbTemperature', 'HourlyWindDirection', 'HourlyRelativeHumidity'],
        units: 'standard',
      },
      createMockContext(),
    );
    expect(result.records).toHaveLength(2);
    expect(result.records[0]).toMatchObject({
      date: '1962-10-12T00:00:00',
      reportType: 'SAO',
      cells: {
        HourlyDryBulbTemperature: { value: 52 },
        HourlyWindDirection: { value: 158 },
        HourlyRelativeHumidity: { value: 59 },
      },
    });
    expect(result.records[1]?.date).toBe('1962-10-12T01:00:00');
  });

  it('preserves duplicate DST fall-back timestamps in stable NCEI order even when input is unsorted', async () => {
    const parsed = JSON.parse(SEATAC_DST_FALLBACK_JSON) as Record<string, string>[];
    // Move the 02:53 row ahead of 00:53 while keeping the two 01:53 rows in NCEI order.
    const reordered = [parsed[0], parsed[4], parsed[1], parsed[2], parsed[3]];
    serveText(JSON.stringify(reordered));
    const result = await hourlyObservations(
      {
        stationId: 'USW00024233',
        startDate: '2024-11-03',
        endDate: '2024-11-03',
        datatypeId: ['HourlyDryBulbTemperature', 'HourlyPrecipitation', 'REM'],
        units: 'standard',
      },
      createMockContext(),
    );
    expect(result.records.map((r) => r.date)).toEqual([
      '2024-11-03T00:53:00',
      '2024-11-03T01:53:00',
      '2024-11-03T01:53:00',
      '2024-11-03T02:53:00',
    ]);
    expect(result.records[1]?.cells.HourlyDryBulbTemperature).toEqual({ value: 47 });
    expect(result.records[1]?.text.REM).toContain('030853Z');
    expect(result.records[2]?.cells.HourlyDryBulbTemperature).toEqual({ value: 46 });
    expect(result.records[2]?.cells.HourlyPrecipitation).toEqual({ value: 0.01 });
    expect(result.records[2]?.text.REM).toContain('030953Z');
  });

  it('handles metric and standard decorations, Central Park pipes, Tokyo international ID, and empty 200', async () => {
    serveText(SEATAC_METRIC_DECORATIONS_JSON);
    const metricDec = await hourlyObservations(
      {
        stationId: 'USW00024233',
        startDate: '2024-12-10',
        endDate: '2024-12-28',
        datatypeId: [...DEFAULT_HOURLY_DATATYPES],
        units: 'metric',
      },
      createMockContext(),
    );
    expect(metricDec.records[0]?.cells.HourlyWindDirection).toEqual({ raw: 'VRB', variable: true });
    expect(metricDec.records[1]?.cells.HourlyVisibility).toEqual({
      value: 2.816,
      raw: '2.816V',
      variable: true,
    });
    expect(metricDec.records[2]?.cells.HourlyVisibility).toEqual({
      value: 0.805,
      raw: '0.805V',
      variable: true,
    });
    expect(metricDec.records[3]?.cells.HourlyPrecipitation).toEqual({ raw: 'T', trace: true });
    expect(metricDec.records[4]?.cells.HourlyVisibility).toEqual({ raw: '*', erroneous: true });

    serveText(SEATAC_STANDARD_DECORATIONS_JSON);
    const stdDec = await hourlyObservations(
      {
        stationId: 'USW00024233',
        startDate: '2024-01-01',
        endDate: '2024-12-31',
        datatypeId: [...DEFAULT_HOURLY_DATATYPES],
        units: 'standard',
      },
      createMockContext(),
    );
    expect(stdDec.records).toHaveLength(5);
    expect(stdDec.records[0]?.date).toBe('2024-03-09T18:53:00');
    expect(stdDec.records[1]?.date).toBe('2024-03-09T18:53:00');
    expect(stdDec.records[2]?.cells.HourlyVisibility).toEqual({
      value: 0.5,
      raw: '0.50V',
      variable: true,
    });
    expect(stdDec.records[3]?.cells.HourlyVisibility).toEqual({ raw: '*', erroneous: true });
    expect(stdDec.records[4]?.cells.HourlyWindSpeed).toEqual({ raw: '*', erroneous: true });

    serveText(CENTRAL_PARK_PIPE_WX_JSON);
    const nyc = await hourlyObservations(
      {
        stationId: 'USW00094728',
        startDate: '2024-01-15',
        endDate: '2024-01-15',
        datatypeId: ['HourlyPresentWeatherType', 'REM'],
        units: 'standard',
      },
      createMockContext(),
    );
    expect(nyc.records[0]?.text.HourlyPresentWeatherType).toBe('-SN:03 |SN |SN');
    expect(nyc.records[0]?.text.REM).toContain('$');

    serveText(TOKYO_INTL_JSON);
    const tokyo = await hourlyObservations(
      {
        stationId: 'JAI0000RJTT',
        startDate: '2024-11-19',
        endDate: '2024-11-19',
        datatypeId: ['HourlyDryBulbTemperature', 'HourlyWindGustSpeed', 'HourlySkyConditions'],
        units: 'standard',
      },
      createMockContext(),
    );
    expect(tokyo.records.map((r) => r.date)).toEqual([
      '2024-11-19T00:00:00',
      '2024-11-19T00:30:00',
    ]);
    expect(tokyo.records[0]?.cells.HourlyWindGustSpeed).toEqual({ value: 40 });
    expect(tokyo.records[1]?.text.HourlySkyConditions).toBe('BKN:07 60');

    serveText('');
    const empty = await hourlyObservations(
      {
        stationId: 'USC00458508',
        startDate: '2024-11-19',
        endDate: '2024-11-20',
        datatypeId: [...DEFAULT_HOURLY_DATATYPES],
        units: 'metric',
      },
      createMockContext(),
    );
    expect(empty.records).toEqual([]);
  });

  it('parses the full-year 14,357-raw -> 13,979-kept Sea-Tac dataset', async () => {
    const rawRows = seatacFullYearRows();
    expect(rawRows).toHaveLength(14_357);
    serveText(JSON.stringify(rawRows));
    const result = await hourlyObservations(
      {
        stationId: 'USW00024233',
        startDate: '2024-01-01',
        endDate: '2024-12-31',
        datatypeId: [...DEFAULT_HOURLY_DATATYPES],
        units: 'standard',
      },
      createMockContext(),
    );
    expect(result.records).toHaveLength(13_979);
    expect(result.records.filter((r) => r.date === '2024-11-03T01:53:00')).toHaveLength(2);
    expect(result.records.some((r) => r.cells.HourlyVisibility?.raw === '0.50V')).toBe(true);
    expect(result.records.some((r) => r.cells.HourlyWindSpeed?.erroneous)).toBe(true);
  });

  it.each([
    [
      'wrong station',
      [{ STATION: 'OTHER000001', DATE: '2024-11-19T18:00:00', REPORT_TYPE: 'FM-15' }],
    ],
    [
      'wrong station on SOD',
      [{ STATION: 'OTHER000001', DATE: '2024-11-19T00:00:00', REPORT_TYPE: 'SOD' }],
    ],
    ['missing DATE', [{ STATION: 'USW00024233', REPORT_TYPE: 'FM-15' }]],
    [
      'bare date instead of timestamp',
      [{ STATION: 'USW00024233', DATE: '2024-11-19', REPORT_TYPE: 'FM-15' }],
    ],
    [
      'invalid calendar date',
      [{ STATION: 'USW00024233', DATE: '2024-02-30T12:00:00', REPORT_TYPE: 'FM-15' }],
    ],
    [
      'before startBound',
      [{ STATION: 'USW00024233', DATE: '2024-11-19T16:59:59', REPORT_TYPE: 'FM-15' }],
    ],
    [
      'after endBound',
      [{ STATION: 'USW00024233', DATE: '2024-11-19T20:00:01', REPORT_TYPE: 'FM-15' }],
    ],
  ])('rejects malformed upstream row (%s) without retry', async (_label, rows) => {
    const fetchMock = serveText(JSON.stringify(rows));
    const error = await rejection(() =>
      hourlyObservations(
        {
          stationId: 'USW00024233',
          startDate: '2024-11-19T17:00:00',
          endDate: '2024-11-19T20:00:00',
          datatypeId: ['HourlyDryBulbTemperature'],
          units: 'standard',
        },
        createMockContext(),
      ),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(error.data?.retryable).toBe(false);
  });

  it('extracts NCEI HTTP 400 errors[].message and honors the 45 s retry deadline and cancellation', async () => {
    const badReqMock = serveText(REVERSED_DATES_400_JSON, 400);
    const badReqErr = await rejection(() =>
      hourlyObservations(
        {
          stationId: 'USW00024233',
          startDate: '2024-11-19',
          endDate: '2024-11-20',
          datatypeId: ['HourlyDryBulbTemperature'],
          units: 'standard',
        },
        createMockContext(),
      ),
    );
    expect(badReqMock).toHaveBeenCalledTimes(1);
    expect(badReqErr.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(badReqErr.message).toContain('The start date can not be after the end date.');

    vi.useFakeTimers();
    const hungMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        }),
    );
    vi.stubGlobal('fetch', hungMock);
    const deadlineErr = await rejection(
      () =>
        hourlyObservations(
          {
            stationId: 'USW00024233',
            startDate: '2024-11-19',
            endDate: '2024-11-19',
            datatypeId: ['HourlyDryBulbTemperature'],
            units: 'metric',
          },
          createMockContext(),
        ),
      45_500,
    );
    expect(deadlineErr.code).toBe(JsonRpcErrorCode.Timeout);
    expect(deadlineErr.data).toMatchObject({
      reason: 'retry_deadline_exceeded',
      deadlineMs: 45_000,
    });
    expect(hungMock).toHaveBeenCalledTimes(3);

    vi.useRealTimers();
    const controller = new AbortController();
    const cancelMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        }),
    );
    vi.stubGlobal('fetch', cancelMock);
    const cancelPending = rejection(() =>
      hourlyObservations(
        {
          stationId: 'USW00024233',
          startDate: '2024-11-19',
          endDate: '2024-11-19',
          datatypeId: ['HourlyDryBulbTemperature'],
          units: 'metric',
        },
        createMockContext({ signal: controller.signal }),
      ),
    );
    await vi.waitFor(() => expect(cancelMock).toHaveBeenCalledTimes(1));
    controller.abort();
    const cancelErr = await cancelPending;
    expect(cancelErr.code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(cancelMock).toHaveBeenCalledTimes(1);
  });

  it('anchors bare dates to T00:00:00 and T23:59:59', () => {
    expect(hourlyStartBound('2024-11-19')).toBe('2024-11-19T00:00:00');
    expect(hourlyEndBound('2024-11-19')).toBe('2024-11-19T23:59:59');
    expect(hourlyStartBound('2024-11-19T17:00:00')).toBe('2024-11-19T17:00:00');
    expect(hourlyEndBound('2024-11-19T20:00:00')).toBe('2024-11-19T20:00:00');
  });
});
