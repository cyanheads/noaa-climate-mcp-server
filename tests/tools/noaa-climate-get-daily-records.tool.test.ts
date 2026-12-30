/**
 * @fileoverview Contract tests for `noaa_climate_get_daily_records` running on
 * the real `AcisService`, stubbing `fetch` at the HTTP boundary and checking
 * both `structuredContent` and `content[]` (`format()` + enrichment trailer)
 * alongside every declared error reason and edge case.
 * @module tests/tools/noaa-climate-get-daily-records.tool.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noaaClimateGetDailyRecords } from '@/mcp-server/tools/definitions/noaa-climate-get-daily-records.tool.js';
import { ACIS_STN_DATA_URL, initAcisService } from '@/services/acis/acis-service.js';
import {
  ACIS_503_HTML,
  BAD_ARGS_400_TEXT,
  DEN_ALL_TIME_SMRY_JSON,
  DEN_DEC26_JSON,
  eywAllTimeN100Json,
  hundredWayTieAllTimeJson,
  ORD_FEB29_LEAP_JSON,
  PFIP1_DEC26_JSON,
  PHX_JUN15_JSON,
  UNKNOWN_SID_JSON,
  US10ADAM002_ALL_TIME_SMRY_JSON,
  USW00024233_DEC26_JSON,
  WASS1_ALL_TIME_SMRY_JSON,
  WASS1_DEC26_JSON,
} from '../fixtures/acis.js';
import { allText } from '../helpers/content.js';
import { contractFailure } from '../helpers/contract-failure.js';

/** Past summed 1 s + 2 s + 4 s backoff with +25% jitter. */
const BACKOFF_WINDOW_MS = 10_000;

/** Strict wire schema: tool output + enrichment fields, nothing else. */
const Wire = noaaClimateGetDailyRecords.output
  .extend({
    effectiveQuery: z.string(),
    notice: z.string().optional(),
  })
  .strict();

const json =
  (body: string, status = 200, extraHeaders?: Record<string, string>) =>
  () =>
    new Response(body, {
      status,
      headers: { 'Content-Type': 'application/json', ...extraHeaders },
    });

const textResponse =
  (body: string, status: number, contentType = 'text/plain') =>
  () =>
    new Response(body, { status, headers: { 'Content-Type': contentType } });

function serve(respond: (body: Record<string, unknown>) => Response) {
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    expect(String(input)).toBe(ACIS_STN_DATA_URL);
    expect(init?.method).toBe('POST');
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return respond(body);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function call(input: z.input<typeof noaaClimateGetDailyRecords.input>) {
  const response = await runToolContract(noaaClimateGetDailyRecords, input);
  expect(response.isError, allText(response.content)).not.toBe(true);
  return {
    structured: Wire.parse(response.structuredContent),
    text: allText(response.content),
  };
}

async function failureAfterRetries(input: Record<string, unknown>) {
  const pending = contractFailure(noaaClimateGetDailyRecords, input);
  await vi.advanceTimersByTimeAsync(BACKOFF_WINDOW_MS);
  return pending;
}

beforeEach(() => {
  initAcisService();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('single-match ThreadEx city/state resolution', () => {
  it('resolves Denver, CO on Dec 26 in one StnData call with full surface parity', async () => {
    const fetchMock = serve(json(DEN_DEC26_JSON));
    const { structured, text } = await call({ city: 'Denver', state: 'CO', month: 12, day: 26 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(structured).toMatchObject({
      mode: 'calendar_date',
      stationId: 'DENthr',
      stationName: 'Denver Area',
      state: 'CO',
      isThreaded: true,
      month: 12,
      day: 26,
      units: { temperature: '°F', precipitation: 'in', snowfall: 'in' },
      recordHigh: { value: 68, dates: ['1980-12-26'] },
      lowestHigh: { value: 6, dates: ['1916-12-26'] },
      recordLow: {
        value: -5,
        dates: ['1982-12-26', '1916-12-26', '1878-12-26', '1876-12-26'],
      },
      highestLow: { value: 39, dates: ['1890-12-26'] },
      maxPrecipitation: { value: 0.58, dates: ['1877-12-26'] },
      maxSnowfall: { value: 5.2, dates: ['1904-12-26'] },
    });
    expect(structured.effectiveQuery).toContain('station=DENthr, mode=calendar_date, date=12-26');
    expect(structured.notice).toContain('ThreadEx multi-station historical thread DENthr');

    expect(text).toContain('**Station:** DENthr');
    expect(text).toContain('Denver Area');
    expect(text).toContain('68 °F (1980-12-26)');
    expect(text).toContain('-5 °F (1982-12-26, 1916-12-26, 1878-12-26, 1876-12-26)');
    expect(text).toContain('0.58 in (1877-12-26)');
    expect(text).toContain('5.2 in (1904-12-26)');
    expect(text).toContain('isThreaded:** true');
    expect(text).toContain('| snow | 1874-02-01 | 2026-12-28 | 9 | 5 | — |');
  });

  it.each([
    ['St. Louis', 'MO', 'STLthr'],
    ['Ft. Lauderdale', 'FL', 'FLLthr'],
    ['LaGuardia', 'NY', 'LGAthr'],
  ])('resolves %s, %s to %s in one upstream request', async (city, state, expectedSid) => {
    const fetchMock = serve((body) => {
      expect(body.sid).toBe(expectedSid);
      return json(DEN_ALL_TIME_SMRY_JSON)();
    });
    const { structured } = await call({ city, state });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(structured.stationId).toBe(expectedSid);
    expect(structured.mode).toBe('all_time');
  });
});

describe('multi-station cities and unmatched locations', () => {
  it.each([
    ['New York', 'NY', ['NYCthr', 'JFKthr', 'LGAthr']],
    ['Los Angeles', 'CA', ['LAXthr', 'CQTthr']],
    ['Seattle', 'WA', ['SEWthr', 'SEAthr']],
    ['Dallas', 'TX', ['DALthr', 'DFWthr']],
    ['Austin', 'TX', ['ATTthr', 'AUSthr']],
    ['Philadelphia', 'PA', ['PHLthr', 'PFIP1thr']],
    ['Portland', 'OR', ['PDXthr', 'PGWO3thr']],
    ['Baltimore', 'MD', ['BWIthr', 'DMHthr']],
    ['Charleston', 'SC', ['CHSthr', 'CXMthr']],
    ['Rapid City', 'SD', ['RAPthr', 'UNRS2thr']],
    ['Atlantic City', 'NJ', ['ACYthr', '55Nthr']],
  ])(
    'fails %s, %s as ambiguous_city listing every candidate stationId and name with 0 upstream calls',
    async (city, state, expectedSids) => {
      const fetchMock = serve(json(DEN_ALL_TIME_SMRY_JSON));
      const failure = await contractFailure(noaaClimateGetDailyRecords, { city, state });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(failure.code).toBe(JsonRpcErrorCode.ValidationError);
      expect(failure.data.reason).toBe('ambiguous_city');
      const candidates = failure.data.candidates as { stationId: string; name: string }[];
      expect(candidates.map((c) => c.stationId)).toEqual(expectedSids);
      for (const candidate of candidates) {
        expect(failure.message).toContain(candidate.stationId);
        expect(failure.message).toContain(candidate.name);
        expect(failure.text).toContain(candidate.stationId);
        expect(failure.text).toContain(candidate.name);
      }
      expect(failure.text).toContain('stationId');
    },
  );

  it('fails unmatched city in a covered state as location_not_found listing state stations and routing to find_stations', async () => {
    const fetchMock = serve(json(DEN_ALL_TIME_SMRY_JSON));
    const failure = await contractFailure(noaaClimateGetDailyRecords, {
      city: 'Boulder',
      state: 'CO',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(failure.code).toBe(JsonRpcErrorCode.NotFound);
    expect(failure.data.reason).toBe('location_not_found');
    for (const surface of [failure.message, failure.text]) {
      expect(surface).toContain('DENthr (Denver Area)');
      expect(surface).toContain('COSthr (Colorado Springs Area)');
      expect(surface).toContain('PUBthr (Pueblo Area)');
    }
    expect(failure.text).toContain('noaa_climate_find_stations');
    expect(failure.text).toContain('stationId');
  });

  it('fails unmatched city in an uncovered territory (VI) as location_not_found routing to find_stations', async () => {
    const fetchMock = serve(json(DEN_ALL_TIME_SMRY_JSON));
    const failure = await contractFailure(noaaClimateGetDailyRecords, {
      city: 'Charlotte Amalie',
      state: 'VI',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(failure.code).toBe(JsonRpcErrorCode.NotFound);
    expect(failure.data.reason).toBe('location_not_found');
    expect(failure.text).toContain('No ThreadEx stations are bundled for state "VI"');
    expect(failure.text).toContain('noaa_climate_find_stations');
  });
});

describe('input validation', () => {
  it.each([
    ['neither location nor stationId', {}],
    ['city without state', { city: 'Denver' }],
    ['state without city', { state: 'CO' }],
    ['both city/state and stationId', { city: 'Denver', state: 'CO', stationId: 'DENthr' }],
    ['month without day', { stationId: 'DENthr', month: 12 }],
    ['day without month', { stationId: 'DENthr', day: 26 }],
    ['Feb 30', { stationId: 'DENthr', month: 2, day: 30 }],
    ['Apr 31', { stationId: 'DENthr', month: 4, day: 31 }],
    ['Jun 31', { stationId: 'DENthr', month: 6, day: 31 }],
    ['foreign COOP: prefix', { stationId: 'COOP:454769' }],
    ['foreign NEXRAD: prefix', { stationId: 'NEXRAD:KATX' }],
    ['malformed stationId', { stationId: 'not-a-station' }],
  ])('fails %s as validation_error before any upstream request', async (_label, input) => {
    const fetchMock = serve(json(DEN_ALL_TIME_SMRY_JSON));
    const failure = await contractFailure(noaaClimateGetDailyRecords, input);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(failure.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(failure.data.reason).toBe('validation_error');
    expect(failure.text).toContain('reason validation_error');
  });

  it.each([
    { city: 'Denver', state: 'Colorado' },
    { city: '   ', state: 'CO' },
    { stationId: 'DENthr', city: '   ' },
    { stationId: '   ' },
    { stationId: 'DENthr', month: 0, day: 1 },
    { stationId: 'DENthr', month: 13, day: 1 },
    { stationId: 'DENthr', month: 1, day: 32 },
  ])('rejects schema-invalid arguments %j as InvalidParams', async (input) => {
    const fetchMock = serve(json(DEN_ALL_TIME_SMRY_JSON));
    const failure = await contractFailure(noaaClimateGetDailyRecords, input);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
  });
});

describe('stationId normalization, 8-char ThreadEx, and single-station provenance', () => {
  it('strips GHCND: prefix, uppercases all-lowercase GHCN ID, discloses normalization and single-station provenance', async () => {
    const fetchMock = serve((body) => {
      expect(body.sid).toBe('USW00024233');
      return json(USW00024233_DEC26_JSON)();
    });
    const { structured, text } = await call({
      stationId: 'ghcnd:usw00024233 ',
      month: 12,
      day: 26,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(structured.stationId).toBe('USW00024233');
    expect(structured.isThreaded).toBe(false);
    const normNotice = 'Normalized station ID: "ghcnd:usw00024233 " → USW00024233.';
    for (const surface of [structured.notice, text]) {
      expect(surface).toContain(normNotice);
      expect(surface).toContain('Single-station GHCN-Daily record');
    }
  });

  it('preserves mixed-case legacy CoCoRaHS ID without altering case', async () => {
    const fetchMock = serve((body) => {
      expect(body.sid).toBe('US10adam002');
      return json(US10ADAM002_ALL_TIME_SMRY_JSON)();
    });
    const { structured, text } = await call({ stationId: 'US10adam002' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(structured.stationId).toBe('US10adam002');
    expect(structured.isThreaded).toBe(false);
    expect(structured.notice).not.toContain('Normalized station ID');
    expect(text).toContain('US10adam002');
    expect(text).toContain('5.92 in (2013-10-03)');
  });

  it('normalizes 8-char ThreadEx ID and discloses excluded 0.18A accumulated cells on both surfaces', async () => {
    const fetchMock = serve((body) => {
      expect(body.sid).toBe('PFIP1thr');
      return json(PFIP1_DEC26_JSON)();
    });
    const { structured, text } = await call({ stationId: 'pfip1thr 9', month: 12, day: 26 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(structured.stationId).toBe('PFIP1thr');
    expect(structured.isThreaded).toBe(true);
    expect(structured.maxPrecipitation).toEqual({ value: 1.35, dates: ['1975-12-26'] });
    expect(structured.validDateRange.pcpn?.excludedAccumulatedCount).toBe(1);
    for (const surface of [structured.notice, text]) {
      expect(surface).toContain('Normalized station ID: "pfip1thr 9" → PFIP1thr.');
      expect(surface).toContain('Excluded 1 multi-day accumulated ("A"-suffixed) value(s)');
      expect(surface).toContain('pcpn: 1');
    }
  });
});

describe('calendar-date and all-time edge cases on both surfaces', () => {
  it('handles Feb 29 in a non-leap year by clamping sdate/edate and dropping -02-28 rows', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-30T00:00:00Z'));
    initAcisService();
    const fetchMock = serve((body) => {
      expect(body.sdate).toBe('1872-02-29');
      expect(body.edate).toBe('2024-02-29');
      return json(ORD_FEB29_LEAP_JSON)();
    });
    const { structured, text } = await call({ city: 'Chicago', state: 'IL', month: 2, day: 29 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(structured.recordHigh).toEqual({ value: 65, dates: ['1972-02-29'] });
    expect(structured.recordLow).toEqual({ value: -3, dates: ['1884-02-29'] });
    expect(structured.maxPrecipitation).toEqual({ value: 0.55, dates: ['1976-02-29'] });
    expect(text).toContain('**Calendar date:** 02-29');
    expect(text).toContain('65 °F (1972-02-29)');
  });

  it('omits unavailable maxt/mint on WASS1thr and discloses it on both surfaces', async () => {
    serve(json(WASS1_DEC26_JSON));
    const { structured, text } = await call({ stationId: 'WASS1thr', month: 12, day: 26 });
    expect(structured.recordHigh).toBeUndefined();
    expect(structured.recordLow).toBeUndefined();
    expect(structured.maxPrecipitation).toEqual({ value: 1.85, dates: ['1964-12-26'] });
    for (const surface of [structured.notice, text]) {
      expect(surface).toContain('no valid date range for maxt, mint');
    }

    serve(json(WASS1_ALL_TIME_SMRY_JSON));
    const allTime = await call({ stationId: 'WASS1thr' });
    expect(allTime.structured.recordHigh).toBeUndefined();
    expect(allTime.structured.maxPrecipitation).toEqual({ value: 6.65, dates: ['1995-08-26'] });
    expect(allTime.text).toContain('6.65 in (1995-08-26)');
  });

  it('renders trace-only moisture and zero moisture distinctly in calendar-date mode', async () => {
    serve(
      json(
        JSON.stringify({
          meta: {
            state: 'AZ',
            sids: ['PHXthr 9'],
            name: 'Phoenix Area',
            valid_daterange: [
              ['1990-01-01', '2026-12-28'],
              ['1990-01-01', '2026-12-28'],
              ['1990-01-01', '2026-12-28'],
              ['1990-01-01', '2026-12-28'],
            ],
          },
          data: [
            ['2010-06-15', '104', '78', '0.00', '0.0'],
            ['2018-06-15', '95', '82', 'T', '0.0'],
            ['2026-06-15', '108', '85', 'T', '0.0'],
          ],
        }),
      ),
    );
    const { structured, text } = await call({ city: 'Phoenix', state: 'AZ', month: 6, day: 15 });
    expect(structured.maxPrecipitation).toEqual({
      trace: true,
      dates: ['2026-06-15', '2018-06-15'],
    });
    expect(structured.maxPrecipitation).not.toHaveProperty('value');
    expect(structured.maxSnowfall).toEqual({ value: 0, dates: [] });
    expect(text).toContain('**Max precipitation:** trace (2026-06-15, 2018-06-15)');
    expect(text).toContain('**Max snowfall:** 0 in');
  });

  it('surfaces all-time Denver 5-way tie, EYWthr zero-snow trace caveat, and 100-way tiesTruncated on both surfaces', async () => {
    serve(json(DEN_ALL_TIME_SMRY_JSON));
    const den = await call({ city: 'Denver', state: 'CO' });
    expect(den.structured.recordHigh).toEqual({
      value: 105,
      dates: ['2018-06-28', '2012-06-26', '2012-06-25', '2005-07-20', '1878-08-08'],
    });
    expect(den.text).toContain(
      '105 °F (2018-06-28, 2012-06-26, 2012-06-25, 2005-07-20, 1878-08-08)',
    );

    serve(json(eywAllTimeN100Json()));
    const eyw = await call({ stationId: 'EYWthr' });
    expect(eyw.structured.maxSnowfall).toEqual({ value: 0, dates: [] });
    expect(eyw.structured.maxSnowfall?.tiesTruncated).toBeUndefined();
    for (const surface of [eyw.structured.notice, eyw.text]) {
      expect(surface).toContain('ACIS ranks trace ("T") values with 0.0');
      expect(surface).toContain('maxSnowfall');
    }

    serve(json(hundredWayTieAllTimeJson()));
    const mia = await call({ stationId: 'MIAthr' });
    expect(mia.structured.highestLow?.tiesTruncated).toBe(true);
    expect(mia.structured.highestLow?.dates).toHaveLength(100);
    for (const surface of [mia.structured.notice, mia.text]) {
      expect(surface).toContain('100-date ACIS summary limit');
      expect(surface).toContain('highestLow');
    }
    expect(mia.text).toContain('tiesTruncated: true');
  });

  it('formats a sparse payload without meta fields cleanly', async () => {
    serve(json(JSON.stringify({ smry: [[[], []], [[], []], [], []] })));
    const { structured, text } = await call({ stationId: 'DENthr' });
    expect(structured.stationName).toBeUndefined();
    expect(structured.state).toBeUndefined();
    expect(structured.recordHigh).toBeUndefined();
    expect(text).toContain('_No extremes available for this query._');
  });

  it('renders PHX Jun 15 zero snowfall and 3-way 115 °F tie accurately', async () => {
    serve(json(PHX_JUN15_JSON));
    const { structured, text } = await call({ city: 'Phoenix', state: 'AZ', month: 6, day: 15 });
    expect(structured.recordHigh).toEqual({
      value: 115,
      dates: ['2021-06-15', '1974-06-15', '1896-06-15'],
    });
    expect(structured.maxSnowfall).toEqual({ value: 0, dates: [] });
    expect(text).toContain('115 °F (2021-06-15, 1974-06-15, 1896-06-15)');
  });
});

describe('upstream failure routing through the tool contract', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    initAcisService();
  });

  it('routes HTTP 200 Unknown sId to declared station_not_found with recovery hint', async () => {
    serve(json(UNKNOWN_SID_JSON));
    const failure = await contractFailure(noaaClimateGetDailyRecords, {
      stationId: 'USW00099999',
    });
    expect(failure.code).toBe(JsonRpcErrorCode.NotFound);
    expect(failure.data.reason).toBe('station_not_found');
    expect(failure.text).toContain('noaa_climate_find_stations');
    expect(failure.text).toContain('reason station_not_found');
  });

  it('routes HTTP 400 plain text to declared validation_error', async () => {
    serve(textResponse(BAD_ARGS_400_TEXT, 400));
    const failure = await contractFailure(noaaClimateGetDailyRecords, { stationId: 'DENthr' });
    expect(failure.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(failure.data.reason).toBe('validation_error');
    expect(failure.text).toContain(BAD_ARGS_400_TEXT);
  });

  it('routes HTTP 429 to rate_limited after retries and forwards numeric Retry-After', async () => {
    serve(json('{}', 429, { 'Retry-After': '2' }));
    const failure = await failureAfterRetries({ stationId: 'DENthr' });
    expect(failure.code).toBe(JsonRpcErrorCode.RateLimited);
    expect(failure.data.reason).toBe('rate_limited');
    expect(failure.data.retryable).toBe(true);
    expect(failure.data.retryAfter).toBe(2);
    expect(failure.text).toContain('reason rate_limited');
  });

  it('routes HTTP 503 HTML to retryable service_unavailable', async () => {
    serve(textResponse(ACIS_503_HTML, 503, 'text/html'));
    const failure = await failureAfterRetries({ stationId: 'DENthr' });
    expect(failure.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(failure.data.reason).toBe('service_unavailable');
    expect(failure.data.retryable).toBe(true);
    expect(failure.text).toContain('noaa_climate_get_daily_summaries');
  });

  it('routes malformed JSON to non-retryable service_unavailable with do-not-retry override', async () => {
    serve(json('{"unexpected":1}'));
    const failure = await contractFailure(noaaClimateGetDailyRecords, { stationId: 'DENthr' });
    expect(failure.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(failure.data.reason).toBe('service_unavailable');
    expect(failure.data.retryable).toBe(false);
    expect(failure.text).toContain('Do not retry the same call unchanged');
  });

  it('leaves HTTP 504 as undeclared Timeout', async () => {
    serve(textResponse('<html><title>504 Gateway Timeout</title></html>', 504, 'text/html'));
    const failure = await failureAfterRetries({ stationId: 'DENthr' });
    expect(failure.code).toBe(JsonRpcErrorCode.Timeout);
    expect(failure.data.reason).toBeUndefined();
  });

  it('settles caller cancellation as RequestCancelled', async () => {
    vi.useRealTimers();
    initAcisService();
    const controller = new AbortController();
    const fetchMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const pending = contractFailure(
      noaaClimateGetDailyRecords,
      { stationId: 'DENthr' },
      { context: { signal: controller.signal } },
    );
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    controller.abort();
    const failure = await pending;
    expect(failure.code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
