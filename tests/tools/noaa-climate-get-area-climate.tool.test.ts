/**
 * @fileoverview Contract tests for `noaa_climate_get_area_climate` covering both
 * `structuredContent` and rendered `content[]` (`format()`), enrichment
 * disclosures, declared error contracts, schema boundaries, and cancellation.
 * @module tests/tools/noaa-climate-get-area-climate.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noaaClimateGetAreaClimate } from '@/mcp-server/tools/definitions/noaa-climate-get-area-climate.tool.js';
import {
  AREA_CLIMATE_BASE_URL,
  initAreaClimateService,
} from '@/services/area-climate/area-climate-service.js';
import {
  COUNTY_MD_511_TAVG_1_11_JSON,
  COUNTY_WA_033_HDD_1_11_JSON,
  COUNTY_WA_033_PDSI_1_11_JSON,
  COUNTY_WA_033_TAVG_1_11_JSON,
  DIVISIONAL_4503_TAVG_1_11_JSON,
  GLOBAL_PCP_1_11_BASE1991_JSON,
  GLOBAL_PCP_1_11_SPARSE_JSON,
  GLOBAL_TAVG_12_12_JSON,
  NATIONAL_110_TAVG_12_12_JSON,
  NCEI_404_HTML,
  REGIONAL_108_TAVG_12_12_JSON,
  STATE_45_WA_TAVG_12_12_JSON,
  STATE_51_HI_PCP_12_12_JSON,
} from '../fixtures/area-climate.js';
import { allText, firstText } from '../helpers/content.js';
import { contractFailure } from '../helpers/contract-failure.js';

const EXPECTED_ORIGIN = new URL(AREA_CLIMATE_BASE_URL).origin;
const PATH_PREFIX = new URL(AREA_CLIMATE_BASE_URL).pathname;

function serveNcei(routes: Record<string, string>): void {
  vi.mocked(fetch).mockImplementation((input: Parameters<typeof fetch>[0]) => {
    const parsed = new URL(String(input));
    if (parsed.origin !== EXPECTED_ORIGIN) {
      throw new Error(`Unexpected origin: ${parsed.origin}`);
    }
    const relative = parsed.pathname.startsWith(PATH_PREFIX)
      ? `${parsed.pathname.slice(PATH_PREFIX.length)}${parsed.search}`
      : `${parsed.pathname}${parsed.search}`;
    const body = routes[relative];
    if (body !== undefined) {
      return Promise.resolve(
        new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }),
      );
    }
    return Promise.resolve(
      new Response(NCEI_404_HTML, { status: 404, headers: { 'Content-Type': 'text/html' } }),
    );
  });
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
  initAreaClimateService();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('success paths across all 6 scopes — structuredContent and content[] parity', () => {
  it('returns King County WA Nov 2026 stats and full series on both surfaces', async () => {
    serveNcei({
      '/county/time-series/WA-033/tavg/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        COUNTY_WA_033_TAVG_1_11_JSON,
    });

    const result = await runToolContract(noaaClimateGetAreaClimate, {
      locationId: 'fips:53033',
      parameter: 'tavg',
      month: 11,
    });

    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      locationId: 'FIPS:53033',
      scope: 'county',
      parameter: 'tavg',
      month: 11,
      months: 1,
      title: 'King County, Washington November Average Temperature',
      units: 'Degrees Fahrenheit',
      basePeriod: '1901-2000',
      basePeriodAverage: 39.9,
      trendPerDecade: 0.0749,
      summary: {
        year: 2026,
        value: 43.4,
        departure: 3.5,
        rankHighest: 14,
        rankLowest: 119,
        totalYears: 132,
        tiedYears: [],
        recordHigh: { value: 46.2, years: [1899] },
        recordLow: { value: 29.4, years: [1985] },
      },
      effectiveQuery:
        'locationId=FIPS:53033, scope=county, parameter=tavg, month=11, months=1, year=2026',
    });
    const structured = result.structuredContent as {
      citation: string;
      notice: string;
      series: unknown[];
    };
    expect(structured.series).toHaveLength(132);
    expect(structured.citation).toContain('doi:10.7289/V5M32STR');
    expect(structured.notice).toContain('Normalized locationId: "fips:53033" → FIPS:53033.');
    expect(structured.notice).toContain('provisional');

    const text = allText(result.content);
    for (const expected of [
      'King County, Washington November Average Temperature',
      'FIPS:53033',
      'Degrees Fahrenheit',
      '1901-2000',
      '39.9',
      '+0.0749/decade',
      'doi:10.7289/V5M32STR',
      '## Summary (2026)',
      '**Value:** 43.4',
      '**Departure:** +3.5',
      '#14 of 132',
      '#119 of 132',
      '46.2 (1899)',
      '29.4 (1985)',
      '| 1895 | 38.2 | -1.7 |',
      '| 2026 | 43.4 | +3.5 |',
      'Normalized locationId',
      'provisional',
    ]) {
      expect(text).toContain(expected);
    }
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('discloses Contiguous U.S. scope for FIPS:US on both surfaces', async () => {
    serveNcei({
      '/national/time-series/110/tavg/12/12/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        NATIONAL_110_TAVG_12_12_JSON,
    });

    const result = await runToolContract(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:US',
      parameter: 'tavg',
      month: 12,
      months: 12,
    });

    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      locationId: 'FIPS:US',
      scope: 'national',
      basePeriodAverage: 52.01,
      notice: expect.stringContaining('Contiguous U.S. (48 states plus DC)'),
    });
    const text = allText(result.content);
    expect(text).toContain('Contiguous U.S. (48 states plus DC)');
    expect(text).toContain('FIPS:02 (Alaska)');
    expect(text).toContain('FIPS:15 (Hawaii)');
  });

  it('renders ties cleanly for WA state (2025 tied with 1934) and DC (2026 tied with 1985)', async () => {
    serveNcei({
      '/statewide/time-series/45/tavg/12/12/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        STATE_45_WA_TAVG_12_12_JSON,
      '/county/time-series/MD-511/tavg/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        COUNTY_MD_511_TAVG_1_11_JSON,
    });

    const wa = await runToolContract(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:53',
      parameter: 'tavg',
      month: 12,
      months: 12,
    });
    expect(wa.structuredContent).toMatchObject({
      scope: 'statewide',
      summary: {
        year: 2025,
        value: 49.1,
        rankHighest: 2,
        rankLowest: 129,
        tiedYears: [1934],
      },
    });
    expect(allText(wa.content)).toContain('**Tied years:** 1934');
    expect(allText(wa.content)).toContain('#2 of 131');
    expect(allText(wa.content)).toContain('#129 of 131');

    const dc = await runToolContract(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:11',
      parameter: 'tavg',
      month: 11,
      months: 1,
    });
    expect(dc.structuredContent).toMatchObject({
      locationId: 'FIPS:11',
      scope: 'county',
      summary: {
        year: 2026,
        value: 52.3,
        rankHighest: 1,
        rankLowest: 131,
        tiedYears: [1985],
        recordHigh: { value: 52.3, years: [1985, 2026] },
      },
      notice: expect.stringContaining('MD-511'),
    });
    const dcText = allText(dc.content);
    expect(dcText).toContain('52.3 (1985, 2026)');
    expect(dcText).toContain('MD-511');
  });

  it('covers regional and divisional scopes on both surfaces', async () => {
    serveNcei({
      '/regional/time-series/108/tavg/12/12/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        REGIONAL_108_TAVG_12_12_JSON,
      '/divisional/time-series/4503/tavg/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        DIVISIONAL_4503_TAVG_1_11_JSON,
    });

    const regional = await runToolContract(noaaClimateGetAreaClimate, {
      locationId: 'CLIM:108',
      parameter: 'tavg',
      month: 12,
      months: 12,
    });
    expect(regional.structuredContent).toMatchObject({ scope: 'regional', locationId: 'CLIM:108' });
    expect(allText(regional.content)).toContain('Northwest January-December Average Temperature');

    const divisional = await runToolContract(noaaClimateGetAreaClimate, {
      locationId: 'CLIM:5303',
      parameter: 'tavg',
      month: 11,
      months: 1,
    });
    expect(divisional.structuredContent).toMatchObject({
      scope: 'divisional',
      locationId: 'CLIM:5303',
    });
    expect(allText(divisional.content)).toContain(
      'Washington, Climate Division 3 November Average Temperature',
    );
  });

  it('handles Hawaii pctAvg, hdd/pdsi absent units, global tavg departures-only, and sparse global pcp', async () => {
    serveNcei({
      '/statewide/time-series/51/pcp/12/12/data.json?base_prd=true&begbaseyear=1991&endbaseyear=2020':
        STATE_51_HI_PCP_12_12_JSON,
      '/county/time-series/WA-033/hdd/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        COUNTY_WA_033_HDD_1_11_JSON,
      '/county/time-series/WA-033/pdsi/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        COUNTY_WA_033_PDSI_1_11_JSON,
      '/global/time-series/globe/tavg/land_ocean/12/12/data.json': GLOBAL_TAVG_12_12_JSON,
      '/global/time-series/globe/pcp/land_ocean/1/11/data.json?base_prd=true&begbaseyear=1991&endbaseyear=2020':
        GLOBAL_PCP_1_11_BASE1991_JSON,
    });

    const hiPcp = await runToolContract(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:15',
      parameter: 'pcp',
      month: 12,
      months: 12,
    });
    expect(hiPcp.structuredContent).toMatchObject({
      basePeriod: '1991-2020',
      summary: { pctAvg: 68 },
    });
    const hiText = allText(hiPcp.content);
    expect(hiText).toContain('**Percent of average:** 68%');
    expect(hiText).toContain('| Year | Value | Departure | % of Avg |');
    expect(hiText).toContain('| 2025 | 41.96 | -19.77 | 68% |');

    const hdd = await runToolContract(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:53033',
      parameter: 'hdd',
      month: 11,
      months: 1,
    });
    expect(hdd.structuredContent).not.toHaveProperty('units');
    expect(hdd.structuredContent).toMatchObject({
      summary: { value: 649, departure: -104, totalYears: 132 },
      notice: expect.stringContaining('omits a separate units field for hdd'),
    });
    const hddText = allText(hdd.content);
    expect(hddText).not.toContain('**Units:**');
    expect(hddText).toContain('-104');

    const pdsi = await runToolContract(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:53033',
      parameter: 'pdsi',
      month: 11,
      months: 1,
    });
    expect(pdsi.structuredContent).not.toHaveProperty('units');
    expect(pdsi.structuredContent).toMatchObject({
      summary: { value: -2.73, departure: -2.49 },
    });

    const globeTavg = await runToolContract(noaaClimateGetAreaClimate, {
      locationId: 'GLOBE',
      parameter: 'tavg',
      month: 12,
      months: 12,
    });
    expect(globeTavg.structuredContent).toMatchObject({
      locationId: 'globe',
      scope: 'global',
      units: 'Degrees Celsius',
      basePeriod: '1901-2000',
      summary: { year: 2025, departure: 1.12, totalYears: 176 },
    });
    expect(globeTavg.structuredContent).not.toHaveProperty('basePeriodAverage');
    const globeTavgText = allText(globeTavg.content);
    expect(globeTavgText).toContain('| Year | Departure |');
    expect(globeTavgText).not.toContain('| Year | Value |');
    expect(globeTavgText).toContain('global/time-series');
    expect(globeTavgText).toContain('Normalized locationId: "GLOBE" → globe.');

    const globePcp = await runToolContract(noaaClimateGetAreaClimate, {
      locationId: 'globe',
      parameter: 'pcp',
      month: 11,
      months: 1,
    });
    expect(globePcp.structuredContent).toMatchObject({
      basePeriod: '1991-2020',
      basePeriodAverage: 80.59,
      summary: { value: 82.84, departure: 2.25, pctAvg: 102.8 },
    });

    // Sparse global pcp without base_period/departure/pctavg renders without inventing columns.
    initAreaClimateService();
    serveNcei({
      '/global/time-series/globe/pcp/land_ocean/1/11/data.json?base_prd=true&begbaseyear=1991&endbaseyear=2020':
        GLOBAL_PCP_1_11_SPARSE_JSON,
    });
    const sparsePcp = await runToolContract(noaaClimateGetAreaClimate, {
      locationId: 'globe',
      parameter: 'pcp',
      month: 11,
      months: 1,
    });
    expect(sparsePcp.structuredContent).not.toHaveProperty('basePeriod');
    const sparseText = allText(sparsePcp.content);
    expect(sparseText).toContain('| Year | Value |');
    expect(sparseText).not.toContain('Departure');
    expect(sparseText).not.toContain('% of Avg');
  });

  it('escapes Markdown metacharacters in upstream titles on format()', () => {
    const blocks = noaaClimateGetAreaClimate.format!({
      locationId: 'FIPS:53033',
      scope: 'county',
      parameter: 'tavg',
      month: 11,
      months: 1,
      title: 'Test *County* [WA]',
      summary: {
        year: 2026,
        value: 43.4,
        rankHighest: 1,
        rankLowest: 1,
        totalYears: 1,
        tiedYears: [],
        recordHigh: { value: 43.4, years: [2026] },
        recordLow: { value: 43.4, years: [2026] },
      },
      series: [{ year: 2026, value: 43.4 }],
      citation: 'doi:10.7289/V5M32STR',
    });
    const text = firstText(blocks);
    expect(text).toContain('Test \\*County\\* \\[WA\\]');
  });
});

describe('declared error contracts, boundaries, and cancellation', () => {
  it('declares exactly the five domain error reasons', () => {
    expect(noaaClimateGetAreaClimate.errors?.map((e) => e.reason).sort()).toEqual([
      'location_not_found',
      'rate_limited',
      'service_unavailable',
      'validation_error',
      'year_out_of_range',
    ]);
  });

  it.each([
    ['territory FIPS:72', { locationId: 'FIPS:72', parameter: 'tavg', month: 11 }],
    ['AK hdd', { locationId: 'FIPS:02', parameter: 'hdd', month: 11 }],
    ['HI pdsi', { locationId: 'FIPS:15', parameter: 'pdsi', month: 11 }],
    ['pdsi months > 1', { locationId: 'FIPS:53033', parameter: 'pdsi', month: 12, months: 12 }],
    ['globe tmax', { locationId: 'globe', parameter: 'tmax', month: 11 }],
    ['invalid locationId', { locationId: 'CITY:US530018', parameter: 'tavg', month: 11 }],
  ])(
    'emits validation_error with contract recovery hint for %s (0 fetches)',
    async (_label, input) => {
      const failure = await contractFailure(noaaClimateGetAreaClimate, input);
      expect(failure.code).toBe(JsonRpcErrorCode.ValidationError);
      expect(failure.data.reason).toBe('validation_error');
      expect(failure.data.recovery?.hint).toContain('FIPS:US');
      expect(failure.text).toContain('validation_error');
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['month=0', { locationId: 'FIPS:53033', parameter: 'tavg', month: 0 }],
    ['month=13', { locationId: 'FIPS:53033', parameter: 'tavg', month: 13 }],
    ['months=0', { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 0 }],
    ['months=61', { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 61 }],
    ['empty locationId', { locationId: '', parameter: 'tavg', month: 11 }],
    ['invalid parameter', { locationId: 'FIPS:53033', parameter: 'zndx', month: 11 }],
  ])('rejects schema-invalid %s as InvalidParams before running handler', async (_label, input) => {
    const failure = await contractFailure(noaaClimateGetAreaClimate, input);
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(failure.data.reason).toBe('invalid_arguments');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('maps 404 HTML to location_not_found with CT legacy and Census rename recovery hint on both surfaces', async () => {
    serveNcei({});
    const failure = await contractFailure(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:53999',
      parameter: 'tavg',
      month: 11,
    });
    expect(failure.code).toBe(JsonRpcErrorCode.NotFound);
    expect(failure.data.reason).toBe('location_not_found');
    expect(failure.data.recovery?.hint).toContain('FIPS:09001–09015');
    expect(failure.data.recovery?.hint).toContain('46102');
    expect(failure.text).toContain('location_not_found');
    expect(failure.text).toContain('Recovery:');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('maps absent requested year to year_out_of_range naming the available span', async () => {
    serveNcei({
      '/county/time-series/WA-033/tavg/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        COUNTY_WA_033_TAVG_1_11_JSON,
    });
    const failure = await contractFailure(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:53033',
      parameter: 'tavg',
      month: 11,
      year: 1850,
    });
    expect(failure.code).toBe(JsonRpcErrorCode.NotFound);
    expect(failure.data.reason).toBe('year_out_of_range');
    expect(failure.message).toContain('1895–2026');
    expect(failure.data.recovery?.hint).toContain('Omit year');
    expect(failure.text).toContain('year_out_of_range');
  });

  it('maps HTTP 400 to validation_error, 429 to rate_limited (forwarding Retry-After only), 503/HTML to retryable service_unavailable without internal wrapper keys, malformed schema to non-retryable service_unavailable, and keeps 504 as Timeout', async () => {
    vi.useFakeTimers();

    // 400 → declared validation_error (no retries)
    vi.mocked(fetch).mockImplementation(() =>
      Promise.resolve(new Response('Bad request', { status: 400 })),
    );
    const f400 = await contractFailure(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:53033',
      parameter: 'tavg',
      month: 11,
    });
    expect(f400.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(f400.data.reason).toBe('validation_error');
    expect(f400.text).toContain('validation_error');
    expect(fetch).toHaveBeenCalledTimes(1);

    // 429 → rate_limited forwarding numeric retryAfter without internal wrapper fields
    initAreaClimateService();
    vi.mocked(fetch).mockReset();
    vi.mocked(fetch).mockImplementation(() =>
      Promise.resolve(new Response('', { status: 429, headers: { 'Retry-After': '2' } })),
    );
    const p429 = contractFailure(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:53033',
      parameter: 'tavg',
      month: 11,
    });
    await vi.advanceTimersByTimeAsync(15_000);
    const f429 = await p429;
    expect(f429.code).toBe(JsonRpcErrorCode.RateLimited);
    expect(f429.data.reason).toBe('rate_limited');
    expect(f429.data.retryable).toBe(true);
    expect(f429.data.retryAfter).toBe(2);
    expect(f429.data).not.toHaveProperty('errorSource');
    expect(f429.data).not.toHaveProperty('statusCode');
    expect(f429.data).not.toHaveProperty('operation');
    expect(f429.data).not.toHaveProperty('retryAttempts');
    expect(f429.text).toContain('rate_limited');

    // 503 → retryable service_unavailable without internal wrapper fields
    initAreaClimateService();
    vi.mocked(fetch).mockReset();
    vi.mocked(fetch).mockImplementation(() =>
      Promise.resolve(new Response('unavailable', { status: 503 })),
    );
    const p503 = contractFailure(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:53033',
      parameter: 'tavg',
      month: 11,
    });
    await vi.advanceTimersByTimeAsync(15_000);
    const f503 = await p503;
    expect(f503.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(f503.data.reason).toBe('service_unavailable');
    expect(f503.data.retryable).toBe(true);
    expect(f503.data).not.toHaveProperty('errorSource');
    expect(f503.data).not.toHaveProperty('statusCode');
    expect(f503.data).not.toHaveProperty('operation');
    expect(f503.data).not.toHaveProperty('retryAttempts');
    expect(f503.text).toContain('service_unavailable');

    // Malformed JSON schema → non-retryable service_unavailable with non-retry recovery override
    initAreaClimateService();
    vi.mocked(fetch).mockReset();
    vi.mocked(fetch).mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ wrong: true }), { status: 200 })),
    );
    const fMalformed = await contractFailure(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:53033',
      parameter: 'tavg',
      month: 11,
    });
    expect(fMalformed.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(fMalformed.data.reason).toBe('service_unavailable');
    expect(fMalformed.data.retryable).toBe(false);
    expect(fMalformed.data).not.toHaveProperty('errorSource');
    expect(fMalformed.data).not.toHaveProperty('statusCode');
    expect(fMalformed.data.recovery?.hint).toContain('Do not retry');
    expect(fetch).toHaveBeenCalledTimes(1);

    // 504 → baseline Timeout (not folded into service_unavailable)
    initAreaClimateService();
    vi.mocked(fetch).mockReset();
    vi.mocked(fetch).mockImplementation(() => Promise.resolve(new Response('', { status: 504 })));
    const p504 = contractFailure(noaaClimateGetAreaClimate, {
      locationId: 'FIPS:53033',
      parameter: 'tavg',
      month: 11,
    });
    await vi.advanceTimersByTimeAsync(15_000);
    const f504 = await p504;
    expect(f504.code).toBe(JsonRpcErrorCode.Timeout);
    expect(f504.data.reason).not.toBe('service_unavailable');
  });

  it('settles mid-flight and pre-aborted caller cancellation as RequestCancelled', async () => {
    const midFlight = new AbortController();
    vi.mocked(fetch).mockImplementationOnce(
      (_url, init) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
          queueMicrotask(() => midFlight.abort(new Error('client cancelled')));
        }),
    );

    const failure = await contractFailure(
      noaaClimateGetAreaClimate,
      { locationId: 'FIPS:53033', parameter: 'tavg', month: 11 },
      { context: { signal: midFlight.signal } },
    );
    expect(failure.code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(failure.message).toContain('client cancelled');
    expect(fetch).toHaveBeenCalledTimes(1);

    const preAborted = new AbortController();
    preAborted.abort(new Error('already aborted'));
    const preFailure = await contractFailure(
      noaaClimateGetAreaClimate,
      { locationId: 'FIPS:53033', parameter: 'tavg', month: 11 },
      { context: { signal: preAborted.signal } },
    );
    expect(preFailure.code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(preFailure.message).toContain('already aborted');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
