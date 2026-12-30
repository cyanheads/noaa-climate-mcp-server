/**
 * @fileoverview Unit and transport tests for the ACIS daily-records service:
 * all 428 bundled ThreadEx v21.2 stations, deterministic city/state matching,
 * station ID normalization, Gregorian leap-year date clamping, calendar-date
 * and all-time `smry_only` parsing, and every failure class through the real
 * `withRetry` / `fetchWithTimeout` pipeline.
 * @module tests/services/acis-service.test
 */

import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AcisService } from '@/services/acis/acis-service.js';
import {
  getStateThreadExStations,
  matchThreadExCity,
  tokenizeCityLabel,
} from '@/services/acis/matcher.js';
import {
  ALL_TIME_TIE_LIMIT,
  buildAllTimeRequest,
  buildCalendarDateRange,
  buildCalendarDateRequest,
  isLeapYear,
  isValidMonthDay,
  parseAcisStationId,
  parseAllTimeResponse,
  parseCalendarDateResponse,
} from '@/services/acis/records.js';
import {
  THREADEX_BY_SID,
  THREADEX_CATALOG_DATE,
  THREADEX_CATALOG_VERSION,
  THREADEX_STATIONS,
} from '@/services/acis/threadex-catalog.js';
import {
  ACIS_503_HTML,
  BAD_ARGS_400_TEXT,
  DEN_ALL_TIME_SMRY_JSON,
  DEN_DEC26_JSON,
  eywAllTimeN100Json,
  hundredWayTieAllTimeJson,
  INVALID_SDATE_EDATE_JSON,
  MIA_ALL_TIME_SMRY_JSON,
  ORD_FEB29_LEAP_JSON,
  PFIP1_DEC26_JSON,
  PHX_JUN15_JSON,
  UNKNOWN_SID_JSON,
  US10ADAM002_ALL_TIME_SMRY_JSON,
  USW00024233_DEC26_JSON,
  WASS1_ALL_TIME_SMRY_JSON,
  WASS1_DEC26_JSON,
} from '../fixtures/acis.js';

const BASE = 'https://mock-acis.test/StnData';

/** `withRetry`'s default `maxRetries: 3` plus the first attempt. */
const TOTAL_ATTEMPTS = 4;

/** Past the summed 1 s + 2 s + 4 s backoff (each at most +25% jitter). */
const BACKOFF_WINDOW_MS = 10_000;

const json =
  (body: string, status = 200) =>
  () =>
    new Response(body, { status, headers: { 'Content-Type': 'application/json' } });

const textResponse =
  (body: string, status: number, contentType = 'text/plain') =>
  () =>
    new Response(body, { status, headers: { 'Content-Type': contentType } });

function serve(respond: () => Response) {
  const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => respond());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function sentPayload(fetchMock: ReturnType<typeof serve>, index = 0): Record<string, unknown> {
  const call = fetchMock.mock.calls[index];
  if (!call) {
    throw new Error(`Expected request ${index}, got ${fetchMock.mock.calls.length}`);
  }
  const init = call[1];
  expect(init?.method).toBe('POST');
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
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

describe('ThreadEx v21.2 catalog', () => {
  it('bundles all 428 stations (398 six-char + 30 eight-char) across 59 states/territories', () => {
    expect(THREADEX_CATALOG_VERSION).toBe('21.2');
    expect(THREADEX_CATALOG_DATE).toBe('2026-10-21');
    expect(THREADEX_STATIONS).toHaveLength(428);
    expect(THREADEX_BY_SID.size).toBe(428);

    const sixChar = THREADEX_STATIONS.filter((s) => s.sid.length === 6);
    const eightChar = THREADEX_STATIONS.filter((s) => s.sid.length === 8);
    expect(sixChar).toHaveLength(398);
    expect(eightChar).toHaveLength(30);

    const states = new Set(THREADEX_STATIONS.map((s) => s.state));
    expect(states.size).toBe(59);

    for (const station of THREADEX_STATIONS) {
      expect(station.sid).toMatch(/^[A-Z0-9]{3,5}thr$/);
      expect(station.state).toMatch(/^[A-Z]{2}$/);
      expect(station.name.endsWith(' Area')).toBe(true);
      expect(station.startYear).toBeGreaterThanOrEqual(1843);
      expect(station.startYear).toBeLessThanOrEqual(2026);
      expect(THREADEX_BY_SID.get(station.sid)).toBe(station);
    }

    expect(THREADEX_BY_SID.get('LGAthr')?.alternateNames).toEqual([
      'New York-Laguardia Airport',
      'New York-La Guardia Airport',
      'New York City',
    ]);
    expect(THREADEX_BY_SID.get('NYCthr')?.alternateNames).toEqual([
      'New York City',
      'Central Park',
    ]);
    expect(THREADEX_BY_SID.get('JFKthr')?.alternateNames).toEqual(['New York City']);
    expect(THREADEX_BY_SID.get('DEQthr')?.alternateNames).toEqual(['De Queen']);
    expect(THREADEX_BY_SID.get('BELN4thr')?.alternateNames).toEqual(['Belvidere Bridge']);
    expect(THREADEX_BY_SID.get('MQTthr')?.alternateNames).toEqual(['Marquette']);
  });

  it('self-looks up every bundled station with 0 misses and exactly 8 subset-ambiguous pairs', () => {
    let uniqueHits = 0;
    const ambiguousPairs: string[] = [];
    const misses: string[] = [];

    for (const station of THREADEX_STATIONS) {
      const outcome = matchThreadExCity(station.name, station.state);
      if (outcome.kind === 'matched') {
        expect(outcome.station.sid).toBe(station.sid);
        uniqueHits++;
      } else if (outcome.kind === 'ambiguous') {
        expect(outcome.candidates.some((c) => c.sid === station.sid)).toBe(true);
        ambiguousPairs.push(`${station.sid}:${outcome.candidates.map((c) => c.sid).join(',')}`);
      } else {
        misses.push(station.sid);
      }
    }

    expect(misses).toEqual([]);
    expect(uniqueHits).toBe(420);
    expect(ambiguousPairs.sort()).toEqual([
      'ACYthr:ACYthr,55Nthr',
      'ATTthr:ATTthr,AUSthr',
      'BWIthr:BWIthr,DMHthr',
      'CHSthr:CHSthr,CXMthr',
      'DALthr:DALthr,DFWthr',
      'PDXthr:PDXthr,PGWO3thr',
      'PHLthr:PHLthr,PFIP1thr',
      'RAPthr:RAPthr,UNRS2thr',
    ]);
  });
});

describe('ThreadEx city/state matcher', () => {
  it.each([
    ['Denver', 'CO', 'DENthr'],
    ['denver area', ' co ', 'DENthr'],
    ['Chicago', 'IL', 'ORDthr'],
    ['Washington', 'DC', 'DCAthr'],
    ['San Francisco', 'CA', 'SFOthr'],
    ['St. Louis', 'MO', 'STLthr'],
    ['Saint Louis', 'MO', 'STLthr'],
    ['St. Paul', 'MN', 'MSPthr'],
    ['Saint Paul', 'MN', 'MSPthr'],
    ['St. Cloud', 'MN', 'STCthr'],
    ['Ft. Lauderdale', 'FL', 'FLLthr'],
    ['Fort Worth', 'TX', 'DFWthr'],
    ['Ft. Worth', 'TX', 'DFWthr'],
    ['Mt. Shasta', 'CA', 'MHSthr'],
    ['Mount Mitchell', 'NC', 'MMTN7thr'],
    ['Sault Ste. Marie', 'MI', 'ANJthr'],
    ['LaGuardia', 'NY', 'LGAthr'],
    ['LGA', 'NY', 'LGAthr'],
    ['Central Park', 'NY', 'NYCthr'],
    ['Kennedy Airport', 'NY', 'JFKthr'],
    ['Belvidere Bridge', 'NJ', 'BELN4thr'],
    ['Marquette', 'MI', 'MQTthr'],
    ['Harrisburg', 'PA', 'MDTthr'],
    ['Dulles', 'VA', 'IADthr'],
    ['Portland', 'ME', 'PWMthr'],
    ['San Juan', 'PR', 'SJUthr'],
    ['Guam', 'GU', 'GUMthr'],
    ['Philadelphia Center City', 'PA', 'PFIP1thr'],
    ['Dallas\u2014Fort Worth', 'TX', 'DFWthr'],
    ['De Queen', 'AR', 'DEQthr'],
    ['La Guardia', 'NY', 'LGAthr'],
    ['Washington DC', 'DC', 'DCAthr'],
    ['Washington, D.C.', 'DC', 'DCAthr'],
    ['Denver, CO', 'CO', 'DENthr'],
    ['Key West', 'FL', 'EYWthr'],
    ['Great Falls', 'MT', 'GTFthr'],
    ['Grand Island', 'NE', 'GRIthr'],
    ['International Falls', 'MN', 'INLthr'],
  ])('matches %s, %s uniquely to %s', (city, state, expectedSid) => {
    const result = matchThreadExCity(city, state);
    expect(result.kind).toBe('matched');
    if (result.kind === 'matched') {
      expect(result.station.sid).toBe(expectedSid);
    }
  });

  it.each([
    ['New York', 'NY', ['NYCthr', 'JFKthr', 'LGAthr']],
    ['New York City', 'NY', ['NYCthr', 'JFKthr', 'LGAthr']],
    ['New York, NY', 'NY', ['NYCthr', 'JFKthr', 'LGAthr']],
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
  ])('returns ambiguous for multi-station city %s, %s', (city, state, expectedSids) => {
    const result = matchThreadExCity(city, state);
    expect(result.kind).toBe('ambiguous');
    if (result.kind === 'ambiguous') {
      expect(result.candidates.map((c) => c.sid)).toEqual(expectedSids);
    }
  });

  it.each([
    ['St.', 'MO'],
    ['Ft', 'IN'],
    ['Mount', 'NC'],
    ['Downtown', 'CA'],
    ['Park', 'NY'],
    ['City', 'WA'],
    ['Airport', 'CA'],
    ['County', 'MI'],
    ['San', 'CA'],
    ['West', 'FL'],
    ['Falls', 'MT'],
    ['Denver, TX', 'CO'],
  ])('rejects bare generic token or mismatched-state query %s, %s as not_found', (city, state) => {
    const result = matchThreadExCity(city, state);
    expect(result.kind).toBe('not_found');
  });

  it.each(['', '   ', '---', '...', "'''", 'Area', ' area '])(
    'never matches all stations when normalized tokens are empty (%j)',
    (query) => {
      expect(tokenizeCityLabel(query)).toEqual([]);
      const result = matchThreadExCity(query, 'CO');
      expect(result.kind).toBe('not_found');
      if (result.kind === 'not_found') {
        expect(result.stateStations).toHaveLength(5);
      }
    },
  );

  it('lists state ThreadEx stations for unmatched cities and empty list for uncovered territories', () => {
    const coMiss = matchThreadExCity('Boulder', 'CO');
    expect(coMiss.kind).toBe('not_found');
    if (coMiss.kind === 'not_found') {
      expect(coMiss.stateStations.map((s) => s.sid)).toEqual([
        'ALSthr',
        'COSthr',
        'DENthr',
        'GJTthr',
        'PUBthr',
      ]);
    }

    const viMiss = matchThreadExCity('Charlotte Amalie', 'VI');
    expect(viMiss).toEqual({ kind: 'not_found', stateStations: [] });
    expect(getStateThreadExStations('vi')).toEqual([]);
  });
});

describe('stationId normalization & calendar date bounds', () => {
  it.each([
    ['DENthr', 'DENthr', 'threadex', false],
    ['denthr', 'DENthr', 'threadex', true],
    ['DENTHR', 'DENthr', 'threadex', true],
    [' DENthr 9 ', 'DENthr', 'threadex', true],
    ['DENthr thrdx', 'DENthr', 'threadex', true],
    ['pfip1thr', 'PFIP1thr', 'threadex', true],
    ['PFIP1thr 9', 'PFIP1thr', 'threadex', true],
    ['55nthr', '55Nthr', 'threadex', true],
    ['USW00024233', 'USW00024233', 'ghcnd', false],
    ['GHCND:USW00024233', 'USW00024233', 'ghcnd', true],
    [' ghcnd:usw00024233 ', 'USW00024233', 'ghcnd', true],
    ['US10adam002', 'US10adam002', 'ghcnd', false],
    ['GHCND:US10adam002', 'US10adam002', 'ghcnd', true],
    ['US10box_001', 'US10box_001', 'ghcnd', false],
  ] as const)('normalizes %j → %s (%s, normalized=%s)', (raw, sid, kind, normalized) => {
    expect(parseAcisStationId(raw)).toEqual({ sid, kind, normalized });
  });

  it.each([
    'COOP:454769',
    'NEXRAD:KATX',
    'WBAN:24233',
    'THRDX:DENthr',
    'DENthr 6',
    'DEN',
    'USW0002423',
    'USW000242333',
    '',
    '   ',
  ])('rejects foreign or malformed stationId %j', (raw) => {
    expect(parseAcisStationId(raw)).toBeUndefined();
  });

  it('validates Gregorian month/day pairs and leap years', () => {
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2026)).toBe(false);
    expect(isLeapYear(2100)).toBe(false);

    expect(isValidMonthDay(2, 29)).toBe(true);
    expect(isValidMonthDay(12, 31)).toBe(true);
    expect(isValidMonthDay(2, 30)).toBe(false);
    expect(isValidMonthDay(4, 31)).toBe(false);
    expect(isValidMonthDay(6, 31)).toBe(false);
    expect(isValidMonthDay(9, 31)).toBe(false);
    expect(isValidMonthDay(11, 31)).toBe(false);
    expect(isValidMonthDay(0, 1)).toBe(false);
    expect(isValidMonthDay(13, 1)).toBe(false);
  });

  it('clamps Feb 29 start and end years to Gregorian leap years, skipping century common years', () => {
    expect(buildCalendarDateRange(2, 29, 1871, new Date('2026-06-15T00:00:00Z'))).toEqual({
      sdate: '1872-02-29',
      edate: '2024-02-29',
    });
    expect(buildCalendarDateRange(2, 29, 1899, new Date('2024-03-01T00:00:00Z'))).toEqual({
      sdate: '1904-02-29',
      edate: '2024-02-29',
    });
    expect(buildCalendarDateRange(2, 29, 1900, new Date('2100-06-01T00:00:00Z'))).toEqual({
      sdate: '1904-02-29',
      edate: '2096-02-29',
    });
    expect(buildCalendarDateRange(12, 26, undefined, new Date('2026-12-30T00:00:00Z'))).toEqual({
      sdate: '1840-12-26',
      edate: '2026-12-26',
    });
  });

  it('builds single-request calendar-date and per-elem smry_only all-time payloads', () => {
    const cal = buildCalendarDateRequest(
      { stationId: 'DENthr', month: 12, day: 26 },
      new Date('2026-12-30T00:00:00Z'),
    );
    expect(cal.payload).toEqual({
      sid: 'DENthr',
      sdate: '1872-12-26',
      edate: '2026-12-26',
      meta: ['name', 'state', 'sids', 'valid_daterange'],
      elems: [
        { name: 'maxt', interval: [1, 0, 0], duration: 1 },
        { name: 'mint', interval: [1, 0, 0], duration: 1 },
        { name: 'pcpn', interval: [1, 0, 0], duration: 1 },
        { name: 'snow', interval: [1, 0, 0], duration: 1 },
      ],
    });

    const allTime = buildAllTimeRequest({ stationId: 'DENthr' });
    expect(allTime).not.toHaveProperty('smry_only');
    expect(allTime.sdate).toBe('por');
    expect(allTime.edate).toBe('por');
    expect(allTime.elems).toHaveLength(4);
    for (const elem of allTime.elems) {
      expect(elem.smry_only).toBe(1);
      expect(elem.interval).toBe('dly');
      expect(elem.duration).toBe(1);
    }
  });
});

describe('AcisService — parsing verified calendar-date and all-time captures', () => {
  it('computes Denver Dec 26 extremes, 4-way ties, and valid_daterange-scoped missingYears', async () => {
    const fetchMock = serve(json(DEN_DEC26_JSON));
    const service = new AcisService(BASE, () => new Date('2026-12-30T00:00:00Z'));
    const result = await service.getDailyRecords(
      { stationId: 'DENthr', month: 12, day: 26 },
      createMockContext(),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentPayload(fetchMock)).toMatchObject({
      sid: 'DENthr',
      sdate: '1872-12-26',
      edate: '2026-12-26',
    });

    expect(result.mode).toBe('calendar_date');
    expect(result.stationName).toBe('Denver Area');
    expect(result.state).toBe('CO');
    expect(result.isThreaded).toBe(true);
    expect(result.recordHigh).toEqual({ value: 68, dates: ['1980-12-26'] });
    expect(result.lowestHigh).toEqual({ value: 6, dates: ['1916-12-26'] });
    expect(result.recordLow).toEqual({
      value: -5,
      dates: ['1982-12-26', '1916-12-26', '1878-12-26', '1876-12-26'],
    });
    expect(result.highestLow).toEqual({ value: 39, dates: ['1890-12-26'] });
    expect(result.maxPrecipitation).toEqual({ value: 0.58, dates: ['1877-12-26'] });
    expect(result.maxSnowfall).toEqual({ value: 5.2, dates: ['1904-12-26'] });
    // Leading M rows for snow (1872-12-26, 1873-12-26) precede 1874-02-01 and are excluded.
    expect(result.validDateRange.snow).toEqual({
      start: '1874-02-01',
      end: '2026-12-28',
      observedYears: 9,
      missingYears: 5,
    });
    expect(result.validDateRange.pcpn).toEqual({
      start: '1872-01-01',
      end: '2026-12-28',
      observedYears: 15,
      missingYears: 1,
    });
  });

  it('clamps Feb 29 in a non-leap year, drops -02-28 rows (including 1900), and normalizes -0', async () => {
    const fetchMock = serve(json(ORD_FEB29_LEAP_JSON));
    const service = new AcisService(BASE, () => new Date('2026-12-30T00:00:00Z'));
    const result = await service.getDailyRecords(
      { stationId: 'ORDthr', month: 2, day: 29 },
      createMockContext(),
    );

    expect(sentPayload(fetchMock)).toMatchObject({
      sid: 'ORDthr',
      sdate: '1872-02-29',
      edate: '2024-02-29',
    });
    // Common-year -02-28 rows (1900-02-28 pcpn 1.15, 2015-02-28 mint -10, 1918-02-28 snow 3.4) dropped.
    expect(result.recordHigh).toEqual({ value: 65, dates: ['1972-02-29'] });
    expect(result.lowestHigh).toEqual({ value: 17, dates: ['1980-02-29'] });
    expect(result.recordLow).toEqual({ value: -3, dates: ['1884-02-29'] });
    expect(result.highestLow).toEqual({ value: 44, dates: ['2000-02-29'] });
    expect(result.maxPrecipitation).toEqual({ value: 0.55, dates: ['1976-02-29'] });
    expect(result.maxSnowfall).toEqual({ value: 1, dates: ['2008-02-29'] });
    expect(result.validDateRange.maxt).toEqual({
      start: '1872-06-12',
      end: '2026-12-28',
      observedYears: 8,
      missingYears: 0,
    });
    expect(result.validDateRange.snow).toEqual({
      start: '1884-06-01',
      end: '2026-12-28',
      observedYears: 6,
      missingYears: 1,
    });
  });

  it('excludes A-suffixed accumulated totals and leading/trailing M rows on 8-char PFIP1thr', async () => {
    serve(json(PFIP1_DEC26_JSON));
    const service = new AcisService(BASE, () => new Date('2026-12-30T00:00:00Z'));
    const result = await service.getDailyRecords(
      { stationId: 'PFIP1thr', month: 12, day: 26 },
      createMockContext(),
    );

    expect(result.isThreaded).toBe(true);
    expect(result.recordHigh).toEqual({ value: 69, dates: ['2015-12-26'] });
    expect(result.maxPrecipitation).toEqual({ value: 1.35, dates: ['1975-12-26'] });
    expect(result.excludedAccumulated).toEqual({ pcpn: 1 });
    expect(result.validDateRange.pcpn).toEqual({
      start: '1940-07-01',
      end: '2026-11-30',
      observedYears: 6,
      missingYears: 1,
      excludedAccumulatedCount: 1,
    });
  });

  it('excludes an A-suffixed value even when larger than the real max, excludes S, and normalizes -0 extreme', () => {
    const parsed = parseCalendarDateResponse(
      {
        meta: {
          name: 'Synthetic Station',
          state: 'CO',
          sids: ['USW00099999 6'],
          valid_daterange: [
            ['2000-01-01', '2025-12-31'],
            ['2000-01-01', '2025-12-31'],
            ['2000-01-01', '2025-12-31'],
            ['2000-01-01', '2025-12-31'],
          ],
        },
        data: [
          ['2020-07-04', '80', '-0', '0.00', '0.0'],
          ['2021-07-04', '85', '50', 'S', 'T'],
          ['2022-07-04', '90', '60', '9.99A', 'T'],
          ['2023-07-04', '82', '55', '0.25', '0.0'],
        ],
      },
      { stationId: 'USW00099999', month: 7, day: 4 },
      { sdate: '2000-07-04', edate: '2025-07-04' },
    );

    expect(parsed.isThreaded).toBe(false);
    // -0 must normalize to +0 (Object.is(-0, 0) is false).
    expect(Object.is(parsed.recordLow?.value, 0)).toBe(true);
    expect(parsed.recordLow?.dates).toEqual(['2020-07-04']);
    // 9.99A excluded; real max is 0.25; S counted in missingYears.
    expect(parsed.maxPrecipitation).toEqual({ value: 0.25, dates: ['2023-07-04'] });
    expect(parsed.excludedAccumulated).toEqual({ pcpn: 1 });
    expect(parsed.validDateRange.pcpn).toEqual({
      start: '2000-01-01',
      end: '2025-12-31',
      observedYears: 2,
      missingYears: 1,
      excludedAccumulatedCount: 1,
    });
    // Trace-only snow ranks above 0 with value omitted.
    expect(parsed.maxSnowfall).toEqual({
      trace: true,
      dates: ['2022-07-04', '2021-07-04'],
    });
    expect(parsed.maxSnowfall).not.toHaveProperty('value');
  });

  it('distinguishes measurable > trace > zero on Phoenix Jun 15 and single-station USW00024233', async () => {
    serve(json(PHX_JUN15_JSON));
    const service = new AcisService(BASE, () => new Date('2026-12-30T00:00:00Z'));
    const phx = await service.getDailyRecords(
      { stationId: 'PHXthr', month: 6, day: 15 },
      createMockContext(),
    );
    expect(phx.recordHigh).toEqual({
      value: 115,
      dates: ['2021-06-15', '1974-06-15', '1896-06-15'],
    });
    expect(phx.maxPrecipitation).toEqual({ value: 0.08, dates: ['1918-06-15'] });
    expect(phx.maxSnowfall).toEqual({ value: 0, dates: [] });
    expect(phx.maxSnowfall).not.toHaveProperty('trace');

    serve(json(USW00024233_DEC26_JSON));
    const sea = await service.getDailyRecords(
      { stationId: 'USW00024233', month: 12, day: 26 },
      createMockContext(),
    );
    expect(sea.isThreaded).toBe(false);
    expect(sea.stationName).toBe('SEATTLE TACOMA AIRPORT');
    expect(sea.recordHigh).toEqual({ value: 62, dates: ['1980-12-26'] });
    expect(sea.maxPrecipitation).toEqual({ value: 2.14, dates: ['1974-12-26'] });
    expect(sea.maxSnowfall).toEqual({ value: 8.8, dates: ['1974-12-26'] });
  });

  it('omits elements with empty valid_daterange on WASS1thr in both modes', async () => {
    const service = new AcisService(BASE, () => new Date('2026-12-30T00:00:00Z'));

    serve(json(WASS1_DEC26_JSON));
    const cal = await service.getDailyRecords(
      { stationId: 'WASS1thr', month: 12, day: 26 },
      createMockContext(),
    );
    expect(cal.recordHigh).toBeUndefined();
    expect(cal.lowestHigh).toBeUndefined();
    expect(cal.recordLow).toBeUndefined();
    expect(cal.highestLow).toBeUndefined();
    expect(cal.validDateRange.maxt).toBeUndefined();
    expect(cal.validDateRange.mint).toBeUndefined();
    expect(cal.unavailableElements).toEqual(['maxt', 'mint']);
    expect(cal.maxPrecipitation).toEqual({ value: 1.85, dates: ['1964-12-26'] });
    expect(cal.maxSnowfall).toEqual({ value: 2.5, dates: ['2010-12-26'] });

    serve(json(WASS1_ALL_TIME_SMRY_JSON));
    const allTime = await service.getDailyRecords({ stationId: 'WASS1thr' }, createMockContext());
    expect(allTime.recordHigh).toBeUndefined();
    expect(allTime.recordLow).toBeUndefined();
    expect(allTime.unavailableElements).toEqual(['maxt', 'mint']);
    expect(allTime.maxPrecipitation).toEqual({ value: 6.65, dates: ['1995-08-26'] });
    expect(allTime.maxSnowfall).toEqual({ value: 7.5, dates: ['1961-01-26'] });
  });

  it('parses all-time Denver 5-way tie, Key West zero snow, Miami 100-way tie truncation, and mixed-case GHCND', async () => {
    const service = new AcisService(BASE);

    serve(json(DEN_ALL_TIME_SMRY_JSON));
    const den = await service.getDailyRecords({ stationId: 'DENthr' }, createMockContext());
    expect(den.mode).toBe('all_time');
    expect(den.recordHigh).toEqual({
      value: 105,
      dates: ['2018-06-28', '2012-06-26', '2012-06-25', '2005-07-20', '1878-08-08'],
    });
    expect(den.recordHigh?.tiesTruncated).toBeUndefined();
    expect(den.lowestHigh).toEqual({ value: -10, dates: ['1883-02-03'] });
    expect(den.recordLow).toEqual({ value: -29, dates: ['1875-01-09'] });
    expect(den.highestLow).toEqual({ value: 77, dates: ['1881-07-03'] });
    expect(den.maxPrecipitation).toEqual({ value: 6.5, dates: ['1876-05-22'] });
    expect(den.maxSnowfall).toEqual({ value: 23.6, dates: ['1982-12-24'] });

    serve(json(eywAllTimeN100Json()));
    const eyw = await service.getDailyRecords({ stationId: 'EYWthr' }, createMockContext());
    expect(eyw.recordHigh).toEqual({ value: 97, dates: ['1956-08-26', '1880-07-19'] });
    expect(eyw.recordHigh?.tiesTruncated).toBeUndefined();
    expect(eyw.maxSnowfall).toEqual({ value: 0, dates: [] });
    expect(eyw.maxSnowfall?.tiesTruncated).toBeUndefined();
    expect(eyw.zeroMoistureSmryFields).toEqual(['maxSnowfall']);

    serve(json(MIA_ALL_TIME_SMRY_JSON));
    const mia10 = await service.getDailyRecords({ stationId: 'MIAthr' }, createMockContext());
    expect(mia10.maxSnowfall).toEqual({ value: 0, dates: [] });
    expect(mia10.zeroMoistureSmryFields).toEqual(['maxSnowfall']);

    serve(json(hundredWayTieAllTimeJson()));
    const mia100 = await service.getDailyRecords({ stationId: 'MIAthr' }, createMockContext());
    expect(mia100.highestLow?.value).toBe(84);
    expect(mia100.highestLow?.dates).toHaveLength(ALL_TIME_TIE_LIMIT);
    expect(mia100.highestLow?.tiesTruncated).toBe(true);
    expect(mia100.truncatedTieFields).toEqual(['highestLow']);

    serve(json(US10ADAM002_ALL_TIME_SMRY_JSON));
    const mixed = await service.getDailyRecords({ stationId: 'US10adam002' }, createMockContext());
    expect(mixed.isThreaded).toBe(false);
    expect(mixed.stationName).toBe('JUNIATA 6.0 SSW');
    expect(mixed.maxPrecipitation).toEqual({ value: 5.92, dates: ['2013-10-03'] });
  });

  it('handles sparse ACIS metadata and "M"/"A" tokens in all-time smry without fabricating fields', () => {
    const result = parseAllTimeResponse(
      {
        smry: [
          ['M', [['-0', '1977-01-17']]],
          [[], []],
          [
            ['5.00A', '2012-12-26'],
            ['2.10', '2001-05-01'],
          ],
          [['M', '']],
        ],
      },
      { stationId: 'USW00024233' },
    );
    expect(result.stationName).toBeUndefined();
    expect(result.state).toBeUndefined();
    expect(result.isThreaded).toBe(false);
    expect(result.recordHigh).toBeUndefined();
    expect(Object.is(result.lowestHigh?.value, 0)).toBe(true);
    expect(result.maxPrecipitation).toEqual({ value: 2.1, dates: ['2001-05-01'] });
    expect(result.excludedAccumulated).toEqual({ pcpn: 1 });
    expect(result.maxSnowfall).toBeUndefined();
    expect(result.validDateRange).toEqual({});
  });
});

describe('AcisService — application errors and retry/timeout/cancellation behavior', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('maps HTTP 200 Unknown sId to station_not_found without retrying', async () => {
    const fetchMock = serve(json(UNKNOWN_SID_JSON));
    const error = await rejection(() =>
      new AcisService(BASE).getDailyRecords({ stationId: 'ZZZZZZZZZZZ' }, createMockContext()),
    );
    expect(error.code).toBe(JsonRpcErrorCode.NotFound);
    expect(error.data).toMatchObject({ reason: 'station_not_found', stationId: 'ZZZZZZZZZZZ' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps HTTP 200 invalid sdate/edate to validation_error without retrying', async () => {
    const fetchMock = serve(json(INVALID_SDATE_EDATE_JSON));
    const error = await rejection(() =>
      new AcisService(BASE).getDailyRecords(
        { stationId: 'ORDthr', month: 2, day: 29 },
        createMockContext(),
      ),
    );
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'validation_error',
      upstreamError: 'invalid sdate/edate',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps HTTP 400 plain-text rejection to validation_error without retrying', async () => {
    const fetchMock = serve(textResponse(BAD_ARGS_400_TEXT, 400));
    const error = await rejection(() =>
      new AcisService(BASE).getDailyRecords({ stationId: 'DENthr' }, createMockContext()),
    );
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'validation_error',
      status: 400,
      upstreamMessage: BAD_ARGS_400_TEXT,
    });
    expect(error.message).toContain(BAD_ARGS_400_TEXT);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails malformed JSON schema immediately with retryable: false', async () => {
    const fetchMock = serve(json('{"meta":{"name":"Denver"},"unexpected":true}'));
    const error = await rejection(
      () => new AcisService(BASE).getDailyRecords({ stationId: 'DENthr' }, createMockContext()),
      BACKOFF_WINDOW_MS,
    );
    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(error.data?.retryable).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['HTTP 429', json('{}', 429), JsonRpcErrorCode.RateLimited, 'HTTP 429'],
    [
      'HTTP 503 HTML',
      textResponse(ACIS_503_HTML, 503, 'text/html'),
      JsonRpcErrorCode.ServiceUnavailable,
      'HTTP 503 (503 Service Unavailable)',
    ],
    [
      'HTTP 504',
      textResponse('<html><title>504 Gateway Timeout</title></html>', 504, 'text/html'),
      JsonRpcErrorCode.Timeout,
      'HTTP 504',
    ],
    [
      'HTTP 200 HTML page',
      textResponse(ACIS_503_HTML, 200, 'text/html'),
      JsonRpcErrorCode.ServiceUnavailable,
      'HTML page instead of JSON',
    ],
    [
      'HTTP 200 truncated text',
      textResponse('not json at all', 200),
      JsonRpcErrorCode.ServiceUnavailable,
      'not valid JSON',
    ],
  ])(
    'retries transient %s and surfaces its classified code',
    async (_label, respond, code, phrase) => {
      const fetchMock = serve(respond);
      const error = await rejection(
        () => new AcisService(BASE).getDailyRecords({ stationId: 'DENthr' }, createMockContext()),
        BACKOFF_WINDOW_MS,
      );
      expect(error.code).toBe(code);
      expect(error.message).toContain(phrase);
      expect(fetchMock).toHaveBeenCalledTimes(TOTAL_ATTEMPTS);
    },
  );

  it('recovers when a later retry succeeds after a transient 502', async () => {
    let attempt = 0;
    const fetchMock = serve(() =>
      attempt++ === 0
        ? textResponse('<html><title>502</title></html>', 502, 'text/html')()
        : json(DEN_ALL_TIME_SMRY_JSON)(),
    );
    const pending = new AcisService(BASE).getDailyRecords(
      { stationId: 'DENthr' },
      createMockContext(),
    );
    await vi.advanceTimersByTimeAsync(BACKOFF_WINDOW_MS);
    const result = await pending;
    expect(result.recordHigh?.value).toBe(105);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('settles a hung upstream at the 45 s retry deadline across 20 s attempts', async () => {
    const fetchMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const outcome = new AcisService(BASE)
      .getDailyRecords({ stationId: 'DENthr' }, createMockContext())
      .then(
        () => 'resolved',
        (error: unknown) => error,
      );
    const PENDING = Symbol('pending');
    const current = () => Promise.race([outcome, Promise.resolve(PENDING)]);

    await vi.advanceTimersByTimeAsync(19_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_300);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(44_900 - 21_299);
    expect(await current()).toBe(PENDING);
    await vi.advanceTimersByTimeAsync(200);

    const error = await current();
    expect(error).toBeInstanceOf(McpError);
    if (error instanceof McpError) {
      expect(error.code).toBe(JsonRpcErrorCode.Timeout);
      expect(error.data).toMatchObject({ reason: 'retry_deadline_exceeded', deadlineMs: 45_000 });
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('stops immediately on caller cancellation without retrying', async () => {
    vi.useRealTimers();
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
    const pending = rejection(() =>
      new AcisService(BASE).getDailyRecords(
        { stationId: 'DENthr' },
        createMockContext({ signal: controller.signal }),
      ),
    );
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    controller.abort();
    const error = await pending;
    expect(error.code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
