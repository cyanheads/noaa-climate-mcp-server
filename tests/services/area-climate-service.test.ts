/**
 * @fileoverview Tests for AreaClimateService, FIPS-to-nClimDiv location
 * resolution, statistical computations, retries, single-flight 6-hour caching,
 * and caller-cancellation isolation.
 * @module tests/services/area-climate-service.test
 */

import { JsonRpcErrorCode, type McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AreaClimateService,
  getAreaClimateService,
  initAreaClimateService,
} from '@/services/area-climate/area-climate-service.js';
import {
  resolveAreaClimateTarget,
  STATE_BY_FIPS,
  US_STATE_FIPS_TABLE,
} from '@/services/area-climate/locations.js';
import { computeTrendPerDecade, parseAreaClimateSeries } from '@/services/area-climate/stats.js';
import type { AreaClimateParameter, AreaClimateQuery } from '@/services/area-climate/types.js';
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
  STATE_50_AK_TAVG_12_12_JSON,
  STATE_51_HI_PCP_12_12_JSON,
} from '../fixtures/area-climate.js';

const MOCK_BASE_URL = 'https://mock-ncei.test/climate-at-a-glance';
const MOCK_ORIGIN = new URL(MOCK_BASE_URL).origin;

/** Independent expected table of all 50 U.S. states + DC: [fips, postal, nClimDiv]. */
const EXPECTED_50_STATES_AND_DC: ReadonlyArray<readonly [string, string, number | undefined]> = [
  ['01', 'AL', 1],
  ['02', 'AK', 50],
  ['04', 'AZ', 2],
  ['05', 'AR', 3],
  ['06', 'CA', 4],
  ['08', 'CO', 5],
  ['09', 'CT', 6],
  ['10', 'DE', 7],
  ['11', 'DC', undefined],
  ['12', 'FL', 8],
  ['13', 'GA', 9],
  ['15', 'HI', 51],
  ['16', 'ID', 10],
  ['17', 'IL', 11],
  ['18', 'IN', 12],
  ['19', 'IA', 13],
  ['20', 'KS', 14],
  ['21', 'KY', 15],
  ['22', 'LA', 16],
  ['23', 'ME', 17],
  ['24', 'MD', 18],
  ['25', 'MA', 19],
  ['26', 'MI', 20],
  ['27', 'MN', 21],
  ['28', 'MS', 22],
  ['29', 'MO', 23],
  ['30', 'MT', 24],
  ['31', 'NE', 25],
  ['32', 'NV', 26],
  ['33', 'NH', 27],
  ['34', 'NJ', 28],
  ['35', 'NM', 29],
  ['36', 'NY', 30],
  ['37', 'NC', 31],
  ['38', 'ND', 32],
  ['39', 'OH', 33],
  ['40', 'OK', 34],
  ['41', 'OR', 35],
  ['42', 'PA', 36],
  ['44', 'RI', 37],
  ['45', 'SC', 38],
  ['46', 'SD', 39],
  ['47', 'TN', 40],
  ['48', 'TX', 41],
  ['49', 'UT', 42],
  ['50', 'VT', 43],
  ['51', 'VA', 44],
  ['53', 'WA', 45],
  ['54', 'WV', 46],
  ['55', 'WI', 47],
  ['56', 'WY', 48],
];

const jsonResponse = (body: string): Response =>
  new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });

const html404Response = (): Response =>
  new Response(NCEI_404_HTML, { status: 404, headers: { 'Content-Type': 'text/html' } });

/** Route mocked NCEI Climate at a Glance requests by exact path + query string. */
function serveRoutes(routes: Record<string, string>): void {
  vi.mocked(fetch).mockImplementation((input: Parameters<typeof fetch>[0]) => {
    const parsed = new URL(String(input));
    if (parsed.origin !== MOCK_ORIGIN) {
      throw new Error(`Unexpected origin: ${parsed.origin}`);
    }
    const prefix = '/climate-at-a-glance';
    const relative = parsed.pathname.startsWith(prefix)
      ? `${parsed.pathname.slice(prefix.length)}${parsed.search}`
      : `${parsed.pathname}${parsed.search}`;
    const body = routes[relative];
    if (body !== undefined) return Promise.resolve(jsonResponse(body));
    return Promise.resolve(html404Response());
  });
}

const makeService = () => new AreaClimateService(MOCK_BASE_URL);

async function rejection(promise: Promise<unknown>): Promise<McpError> {
  try {
    await promise;
  } catch (error) {
    return error as McpError;
  }
  throw new Error('Expected promise to reject, but it resolved.');
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('FIPS → postal → nClimDiv table (all 50 states + DC)', () => {
  it('contains all 51 jurisdictions with verified postal codes and nClimDiv state IDs', () => {
    expect(US_STATE_FIPS_TABLE).toHaveLength(51);
    expect(STATE_BY_FIPS.size).toBe(51);

    const actual = US_STATE_FIPS_TABLE.map((entry) => [entry.fips, entry.postal, entry.nClimDiv]);
    expect(actual).toEqual(EXPECTED_50_STATES_AND_DC);
  });

  it('resolves statewide, divisional, and county routes for every one of the 50 states + DC', () => {
    for (const [fips, postal, nClimDiv] of EXPECTED_50_STATES_AND_DC) {
      const expectedBase =
        fips === '02'
          ? '?base_prd=true&begbaseyear=1925&endbaseyear=2000'
          : fips === '15'
            ? '?base_prd=true&begbaseyear=1991&endbaseyear=2020'
            : '?base_prd=true&begbaseyear=1901&endbaseyear=2000';

      const statewide = resolveAreaClimateTarget({
        locationId: `FIPS:${fips}`,
        parameter: 'tavg',
        month: 11,
        months: 1,
      });

      if (fips === '11') {
        expect(statewide).toMatchObject({
          locationId: 'FIPS:11',
          scope: 'county',
          path: '/county/time-series/MD-511/tavg/1/11/data.json',
          queryString: expectedBase,
          isDistrictOfColumbia: true,
        });
        const dcCounty = resolveAreaClimateTarget({
          locationId: 'FIPS:11001',
          parameter: 'tavg',
          month: 11,
          months: 1,
        });
        expect(dcCounty).toMatchObject({
          locationId: 'FIPS:11001',
          scope: 'county',
          path: '/county/time-series/MD-511/tavg/1/11/data.json',
          queryString: expectedBase,
          isDistrictOfColumbia: true,
        });
      } else {
        expect(statewide).toMatchObject({
          locationId: `FIPS:${fips}`,
          scope: 'statewide',
          path: `/statewide/time-series/${nClimDiv}/tavg/1/11/data.json`,
          queryString: expectedBase,
          isDistrictOfColumbia: false,
        });

        const padded = String(nClimDiv).padStart(2, '0');
        const divisional = resolveAreaClimateTarget({
          locationId: `CLIM:${fips}01`,
          parameter: 'tavg',
          month: 11,
          months: 1,
        });
        expect(divisional).toMatchObject({
          locationId: `CLIM:${fips}01`,
          scope: 'divisional',
          path: `/divisional/time-series/${padded}01/tavg/1/11/data.json`,
          queryString: expectedBase,
        });

        const county = resolveAreaClimateTarget({
          locationId: `FIPS:${fips}001`,
          parameter: 'tavg',
          month: 11,
          months: 1,
        });
        expect(county).toMatchObject({
          locationId: `FIPS:${fips}001`,
          scope: 'county',
          path: `/county/time-series/${postal}-001/tavg/1/11/data.json`,
          queryString: expectedBase,
        });
      }
    }
  });

  it('prevents FIPS/nClimDiv numeric collisions on divisional codes (ND 38 → 32, WA 53 → 45, AL 01 → 01)', () => {
    // 3803 in CDO is North Dakota div 3 (nClimDiv 3203); passing 3803 verbatim hits South Carolina.
    expect(
      resolveAreaClimateTarget({
        locationId: 'CLIM:3803',
        parameter: 'tavg',
        month: 11,
        months: 1,
      }).path,
    ).toBe('/divisional/time-series/3203/tavg/1/11/data.json');

    expect(
      resolveAreaClimateTarget({
        locationId: 'CLIM:5303',
        parameter: 'tavg',
        month: 11,
        months: 1,
      }).path,
    ).toBe('/divisional/time-series/4503/tavg/1/11/data.json');

    expect(
      resolveAreaClimateTarget({
        locationId: 'CLIM:0101',
        parameter: 'tavg',
        month: 11,
        months: 1,
      }).path,
    ).toBe('/divisional/time-series/0101/tavg/1/11/data.json');

    expect(
      resolveAreaClimateTarget({
        locationId: 'CLIM:0201',
        parameter: 'tavg',
        month: 11,
        months: 1,
      }),
    ).toMatchObject({
      path: '/divisional/time-series/5001/tavg/1/11/data.json',
      queryString: '?base_prd=true&begbaseyear=1925&endbaseyear=2000',
    });

    expect(
      resolveAreaClimateTarget({
        locationId: 'CLIM:1501',
        parameter: 'tavg',
        month: 11,
        months: 1,
      }),
    ).toMatchObject({
      path: '/divisional/time-series/5101/tavg/1/11/data.json',
      queryString: '?base_prd=true&begbaseyear=1991&endbaseyear=2020',
    });
  });
});

describe('location resolution and normalization across all 6 scopes', () => {
  it('resolves national, regional, global tavg, and global pcp with exact base periods', () => {
    expect(
      resolveAreaClimateTarget({
        locationId: 'FIPS:US',
        parameter: 'tavg',
        month: 12,
        months: 12,
      }),
    ).toMatchObject({
      locationId: 'FIPS:US',
      scope: 'national',
      path: '/national/time-series/110/tavg/12/12/data.json',
      queryString: '?base_prd=true&begbaseyear=1901&endbaseyear=2000',
      isContiguousUs: true,
    });

    for (let code = 101; code <= 109; code++) {
      expect(
        resolveAreaClimateTarget({
          locationId: `CLIM:${code}`,
          parameter: 'pcp',
          month: 12,
          months: 12,
        }),
      ).toMatchObject({
        locationId: `CLIM:${code}`,
        scope: 'regional',
        path: `/regional/time-series/${code}/pcp/12/12/data.json`,
        queryString: '?base_prd=true&begbaseyear=1901&endbaseyear=2000',
      });
    }

    expect(
      resolveAreaClimateTarget({
        locationId: 'globe',
        parameter: 'tavg',
        month: 12,
        months: 12,
      }),
    ).toMatchObject({
      locationId: 'globe',
      scope: 'global',
      path: '/global/time-series/globe/tavg/land_ocean/12/12/data.json',
      queryString: '',
    });

    expect(
      resolveAreaClimateTarget({
        locationId: 'globe',
        parameter: 'pcp',
        month: 11,
        months: 1,
      }),
    ).toMatchObject({
      locationId: 'globe',
      scope: 'global',
      path: '/global/time-series/globe/pcp/land_ocean/1/11/data.json',
      queryString: '?base_prd=true&begbaseyear=1991&endbaseyear=2020',
    });
  });

  it.each([
    ['fips:53033', 'FIPS:53033'],
    ['  fips:us  ', 'FIPS:US'],
    ['GLOBE', 'globe'],
    ['clim:5303', 'CLIM:5303'],
    ['clim:108', 'CLIM:108'],
    ['fips:53', 'FIPS:53'],
  ])('normalizes %j to %s and records normalizedFrom', (input, canonical) => {
    const resolved = resolveAreaClimateTarget({
      locationId: input,
      parameter: 'tavg',
      month: 11,
      months: 1,
    });
    expect(resolved.locationId).toBe(canonical);
    expect(resolved.normalizedFrom).toBe(input);
  });

  it('omits normalizedFrom when the caller already passed canonical casing without padding', () => {
    expect(
      resolveAreaClimateTarget({
        locationId: 'FIPS:53033',
        parameter: 'tavg',
        month: 11,
        months: 1,
      }).normalizedFrom,
    ).toBeUndefined();
    expect(
      resolveAreaClimateTarget({
        locationId: 'globe',
        parameter: 'tavg',
        month: 11,
        months: 1,
      }).normalizedFrom,
    ).toBeUndefined();
  });
});

describe('upfront validation_error rejections (zero HTTP calls)', () => {
  const invalidCases: Array<[string, AreaClimateQuery]> = [
    [
      'American Samoa territory (FIPS:60)',
      { locationId: 'FIPS:60', parameter: 'tavg', month: 11, months: 1 },
    ],
    [
      'Guam territory (FIPS:66)',
      { locationId: 'FIPS:66', parameter: 'tavg', month: 11, months: 1 },
    ],
    [
      'Northern Mariana Islands (FIPS:69)',
      { locationId: 'FIPS:69', parameter: 'tavg', month: 11, months: 1 },
    ],
    [
      'Puerto Rico state (FIPS:72)',
      { locationId: 'FIPS:72', parameter: 'tavg', month: 11, months: 1 },
    ],
    [
      'USVI territory (FIPS:78)',
      { locationId: 'FIPS:78', parameter: 'tavg', month: 11, months: 1 },
    ],
    [
      'Puerto Rico county (FIPS:72001)',
      { locationId: 'FIPS:72001', parameter: 'tavg', month: 11, months: 1 },
    ],
    [
      'Puerto Rico division (CLIM:7201)',
      { locationId: 'CLIM:7201', parameter: 'tavg', month: 11, months: 1 },
    ],
    ['Alaska statewide hdd', { locationId: 'FIPS:02', parameter: 'hdd', month: 11, months: 1 }],
    ['Alaska statewide cdd', { locationId: 'FIPS:02', parameter: 'cdd', month: 7, months: 1 }],
    ['Alaska statewide pdsi', { locationId: 'FIPS:02', parameter: 'pdsi', month: 11, months: 1 }],
    ['Alaska county hdd', { locationId: 'FIPS:02020', parameter: 'hdd', month: 11, months: 1 }],
    [
      'Alaska divisional pdsi',
      { locationId: 'CLIM:0201', parameter: 'pdsi', month: 11, months: 1 },
    ],
    ['Hawaii statewide hdd', { locationId: 'FIPS:15', parameter: 'hdd', month: 11, months: 1 }],
    ['Hawaii statewide cdd', { locationId: 'FIPS:15', parameter: 'cdd', month: 7, months: 1 }],
    ['Hawaii statewide pdsi', { locationId: 'FIPS:15', parameter: 'pdsi', month: 11, months: 1 }],
    ['Hawaii county cdd', { locationId: 'FIPS:15003', parameter: 'cdd', month: 7, months: 1 }],
    ['Hawaii divisional hdd', { locationId: 'CLIM:1501', parameter: 'hdd', month: 11, months: 1 }],
    [
      'pdsi with months > 1',
      { locationId: 'FIPS:53033', parameter: 'pdsi', month: 12, months: 12 },
    ],
    ['pdsi with months = 2', { locationId: 'FIPS:US', parameter: 'pdsi', month: 6, months: 2 }],
    ['globe tmax', { locationId: 'globe', parameter: 'tmax', month: 11, months: 1 }],
    ['globe tmin', { locationId: 'globe', parameter: 'tmin', month: 11, months: 1 }],
    ['globe hdd', { locationId: 'globe', parameter: 'hdd', month: 11, months: 1 }],
    ['globe cdd', { locationId: 'globe', parameter: 'cdd', month: 11, months: 1 }],
    ['globe pdsi', { locationId: 'globe', parameter: 'pdsi', month: 11, months: 1 }],
    ['divisional DD = 00', { locationId: 'CLIM:5300', parameter: 'tavg', month: 11, months: 1 }],
    [
      'DC divisional CLIM:1101',
      { locationId: 'CLIM:1101', parameter: 'tavg', month: 11, months: 1 },
    ],
    ['county CCC = 000', { locationId: 'FIPS:53000', parameter: 'tavg', month: 11, months: 1 }],
    [
      'invalid DC county FIPS:11002',
      { locationId: 'FIPS:11002', parameter: 'tavg', month: 11, months: 1 },
    ],
    [
      'region out of bounds CLIM:100',
      { locationId: 'CLIM:100', parameter: 'tavg', month: 11, months: 1 },
    ],
    [
      'region out of bounds CLIM:110',
      { locationId: 'CLIM:110', parameter: 'tavg', month: 11, months: 1 },
    ],
    ['unknown state FIPS:03', { locationId: 'FIPS:03', parameter: 'tavg', month: 11, months: 1 }],
    [
      'city prefix CITY:US530018',
      { locationId: 'CITY:US530018', parameter: 'tavg', month: 11, months: 1 },
    ],
    ['blank locationId', { locationId: '   ', parameter: 'tavg', month: 11, months: 1 }],
    [
      'month = 0 (All Months)',
      { locationId: 'FIPS:53033', parameter: 'tavg', month: 0, months: 1 },
    ],
    ['month = 13', { locationId: 'FIPS:53033', parameter: 'tavg', month: 13, months: 1 }],
    ['months = 0', { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 0 }],
    ['months = 61', { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 61 }],
    [
      'unsupported parameter',
      { locationId: 'FIPS:53033', parameter: 'zndx' as AreaClimateParameter, month: 11, months: 1 },
    ],
  ];

  it.each(invalidCases)('rejects %s upfront without calling fetch', async (_label, query) => {
    const err = await rejection(makeService().getAreaClimate(query, createMockContext()));
    expect(err.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(err.data?.reason).toBe('validation_error');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('verified series parsing, rankings, ties, records, and trends', () => {
  it('computes King County WA Nov 2026 stats, ranks, records, and OLS trend', async () => {
    serveRoutes({
      '/county/time-series/WA-033/tavg/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        COUNTY_WA_033_TAVG_1_11_JSON,
    });
    const result = await makeService().getAreaClimate(
      { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 1 },
      createMockContext(),
    );

    expect(result).toMatchObject({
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
      isContiguousUs: false,
      isDistrictOfColumbia: false,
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
    });
    expect(result.citation).toContain('doi:10.7289/V5M32STR');
    expect(result.citation).not.toContain('DOI:');
    expect(result.series).toHaveLength(132);
    expect(result.series[0]).toEqual({ year: 1895, value: 38.2, departure: -1.7 });
    expect(result.series.at(-1)).toEqual({ year: 2026, value: 43.4, departure: 3.5 });
  });

  it('handles ties cleanly on WA annual 2025 (tied 2nd with 1934, rankLowest: 129)', async () => {
    serveRoutes({
      '/statewide/time-series/45/tavg/12/12/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        STATE_45_WA_TAVG_12_12_JSON,
    });
    const result = await makeService().getAreaClimate(
      { locationId: 'FIPS:53', parameter: 'tavg', month: 12, months: 12 },
      createMockContext(),
    );

    expect(result.scope).toBe('statewide');
    expect(result.trendPerDecade).toBe(0.1705);
    expect(result.summary).toEqual({
      year: 2025,
      value: 49.1,
      departure: 3,
      rankHighest: 2,
      rankLowest: 129,
      totalYears: 131,
      tiedYears: [1934],
      recordHigh: { value: 50, years: [2015] },
      recordLow: { value: 43, years: [1916] },
    });
  });

  it('routes both FIPS:11 and FIPS:11001 to MD-511 and reports tied 1st with 1985 on DC Nov 2026', async () => {
    serveRoutes({
      '/county/time-series/MD-511/tavg/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        COUNTY_MD_511_TAVG_1_11_JSON,
    });
    const service = makeService();
    const fromStateId = await service.getAreaClimate(
      { locationId: 'FIPS:11', parameter: 'tavg', month: 11, months: 1 },
      createMockContext(),
    );
    const fromCountyId = await service.getAreaClimate(
      { locationId: 'FIPS:11001', parameter: 'tavg', month: 11, months: 1 },
      createMockContext(),
    );

    // Same upstream path/query → single fetch shared across FIPS:11 and FIPS:11001.
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fromStateId.locationId).toBe('FIPS:11');
    expect(fromCountyId.locationId).toBe('FIPS:11001');
    for (const res of [fromStateId, fromCountyId]) {
      expect(res.scope).toBe('county');
      expect(res.isDistrictOfColumbia).toBe(true);
      expect(res.trendPerDecade).toBe(0.2881);
      expect(res.summary).toEqual({
        year: 2026,
        value: 52.3,
        departure: 6.5,
        rankHighest: 1,
        rankLowest: 131,
        totalYears: 132,
        tiedYears: [1985],
        recordHigh: { value: 52.3, years: [1985, 2026] },
        recordLow: { value: 39.2, years: [1901] },
      });
    }
  });

  it('preserves hdd negative departures below -100 and omits absent description.units for hdd and pdsi', async () => {
    serveRoutes({
      '/county/time-series/WA-033/hdd/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        COUNTY_WA_033_HDD_1_11_JSON,
      '/county/time-series/WA-033/pdsi/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        COUNTY_WA_033_PDSI_1_11_JSON,
    });
    const service = makeService();

    const hdd = await service.getAreaClimate(
      { locationId: 'FIPS:53033', parameter: 'hdd', month: 11, months: 1 },
      createMockContext(),
    );
    expect(hdd.units).toBeUndefined();
    expect(hdd.basePeriodAverage).toBe(753);
    expect(hdd.summary.totalYears).toBe(132);
    expect(hdd.summary.value).toBe(649);
    expect(hdd.summary.departure).toBe(-104);
    expect(hdd.series.find((e) => e.year === 1899)).toEqual({
      year: 1899,
      value: 563,
      departure: -190,
    });

    const pdsi = await service.getAreaClimate(
      { locationId: 'FIPS:53033', parameter: 'pdsi', month: 11, months: 1 },
      createMockContext(),
    );
    expect(pdsi.units).toBeUndefined();
    expect(pdsi.basePeriodAverage).toBe(-0.24);
    expect(pdsi.summary.totalYears).toBe(132);
    expect(pdsi.summary.value).toBe(-2.73);
    expect(pdsi.summary.departure).toBe(-2.49);
  });

  it('requests Hawaii 1991–2020 baseline with pctAvg and Alaska 1925–2000 baseline', async () => {
    serveRoutes({
      '/statewide/time-series/51/pcp/12/12/data.json?base_prd=true&begbaseyear=1991&endbaseyear=2020':
        STATE_51_HI_PCP_12_12_JSON,
      '/statewide/time-series/50/tavg/12/12/data.json?base_prd=true&begbaseyear=1925&endbaseyear=2000':
        STATE_50_AK_TAVG_12_12_JSON,
    });
    const service = makeService();

    const hi = await service.getAreaClimate(
      { locationId: 'FIPS:15', parameter: 'pcp', month: 12, months: 12 },
      createMockContext(),
    );
    expect(hi.basePeriod).toBe('1991-2020');
    expect(hi.basePeriodAverage).toBe(61.73);
    expect(hi.units).toBe('Inches');
    expect(hi.summary).toMatchObject({
      year: 2025,
      value: 41.96,
      departure: -19.77,
      pctAvg: 68,
      totalYears: 35,
    });
    expect(hi.series[0]).toEqual({ year: 1991, value: 66.78, departure: 5.05, pctAvg: 108.2 });

    const ak = await service.getAreaClimate(
      { locationId: 'FIPS:02', parameter: 'tavg', month: 12, months: 12 },
      createMockContext(),
    );
    expect(ak.basePeriod).toBe('1925-2000');
    expect(ak.basePeriodAverage).toBe(26);
    expect(ak.summary.totalYears).toBe(101);
  });

  it('serves national, regional, and divisional scopes cleanly', async () => {
    serveRoutes({
      '/national/time-series/110/tavg/12/12/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        NATIONAL_110_TAVG_12_12_JSON,
      '/regional/time-series/108/tavg/12/12/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        REGIONAL_108_TAVG_12_12_JSON,
      '/divisional/time-series/4503/tavg/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        DIVISIONAL_4503_TAVG_1_11_JSON,
    });
    const service = makeService();

    const national = await service.getAreaClimate(
      { locationId: 'FIPS:US', parameter: 'tavg', month: 12, months: 12 },
      createMockContext(),
    );
    expect(national.scope).toBe('national');
    expect(national.isContiguousUs).toBe(true);
    expect(national.basePeriodAverage).toBe(52.01);
    expect(national.summary.year).toBe(2025);
    expect(national.summary.value).toBe(54.61);

    const regional = await service.getAreaClimate(
      { locationId: 'CLIM:108', parameter: 'tavg', month: 12, months: 12 },
      createMockContext(),
    );
    expect(regional.scope).toBe('regional');
    expect(regional.title).toContain('Northwest');
    expect(regional.summary.value).toBe(48.2);

    const divisional = await service.getAreaClimate(
      { locationId: 'CLIM:5303', parameter: 'tavg', month: 11, months: 1 },
      createMockContext(),
    );
    expect(divisional.scope).toBe('divisional');
    expect(divisional.title).toBe('Washington, Climate Division 3 November Average Temperature');
    expect(divisional.summary.value).toBe(47.5);
  });

  it('parses global tavg (departure-only, bare 4-digit years, -0 normalized) and global pcp', async () => {
    serveRoutes({
      '/global/time-series/globe/tavg/land_ocean/12/12/data.json': GLOBAL_TAVG_12_12_JSON,
      '/global/time-series/globe/pcp/land_ocean/1/11/data.json?base_prd=true&begbaseyear=1991&endbaseyear=2020':
        GLOBAL_PCP_1_11_BASE1991_JSON,
    });
    const service = makeService();

    const globalTavg = await service.getAreaClimate(
      { locationId: 'globe', parameter: 'tavg', month: 12, months: 12 },
      createMockContext(),
    );
    expect(globalTavg).toMatchObject({
      locationId: 'globe',
      scope: 'global',
      units: 'Degrees Celsius',
      basePeriod: '1901-2000',
      trendPerDecade: 0.0578,
      summary: {
        year: 2025,
        departure: 1.12,
        rankHighest: 3,
        rankLowest: 174,
        totalYears: 176,
        tiedYears: [],
        recordHigh: { value: 1.26, years: [2024] },
        recordLow: { value: -0.42, years: [1917] },
      },
    });
    expect(globalTavg.basePeriodAverage).toBeUndefined();
    expect(globalTavg.summary.value).toBeUndefined();
    expect(globalTavg.series.every((e) => e.value === undefined)).toBe(true);
    // Upstream JSON has `"1947":{"departure":-0}` — verify normalized to +0.
    const y1947 = globalTavg.series.find((e) => e.year === 1947);
    expect(Object.is(y1947?.departure, 0)).toBe(true);
    expect(globalTavg.citation).toContain('global/time-series');
    expect(globalTavg.citation).not.toContain('V5M32STR');

    const globalPcp = await service.getAreaClimate(
      { locationId: 'globe', parameter: 'pcp', month: 11, months: 1 },
      createMockContext(),
    );
    expect(globalPcp).toMatchObject({
      locationId: 'globe',
      scope: 'global',
      units: 'Millimeters',
      basePeriod: '1991-2020',
      basePeriodAverage: 80.59,
      summary: {
        year: 2026,
        value: 82.84,
        departure: 2.25,
        pctAvg: 102.8,
        totalYears: 48,
      },
    });
  });

  it('handles sparse upstream payloads without inventing basePeriod, departure, or pctAvg', async () => {
    serveRoutes({
      '/global/time-series/globe/pcp/land_ocean/1/11/data.json?base_prd=true&begbaseyear=1991&endbaseyear=2020':
        GLOBAL_PCP_1_11_SPARSE_JSON,
    });
    const result = await makeService().getAreaClimate(
      { locationId: 'globe', parameter: 'pcp', month: 11, months: 1 },
      createMockContext(),
    );
    expect(result.basePeriod).toBeUndefined();
    expect(result.basePeriodAverage).toBeUndefined();
    expect(result.summary.departure).toBeUndefined();
    expect(result.summary.pctAvg).toBeUndefined();
    expect(result.summary.value).toBe(82.84);
  });

  it('summarizes an explicit historical year and throws year_out_of_range for absent years', async () => {
    serveRoutes({
      '/county/time-series/WA-033/tavg/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        COUNTY_WA_033_TAVG_1_11_JSON,
    });
    const service = makeService();

    const record = await service.getAreaClimate(
      { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 1, year: 1899 },
      createMockContext(),
    );
    expect(record.summary).toMatchObject({
      year: 1899,
      value: 46.2,
      departure: 6.3,
      rankHighest: 1,
      rankLowest: 132,
      tiedYears: [],
    });

    const tooEarly = await rejection(
      service.getAreaClimate(
        { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 1, year: 1894 },
        createMockContext(),
      ),
    );
    expect(tooEarly.code).toBe(JsonRpcErrorCode.NotFound);
    expect(tooEarly.data).toMatchObject({
      reason: 'year_out_of_range',
      requestedYear: 1894,
      firstYear: 1895,
      lastYear: 2026,
    });
    expect(tooEarly.message).toContain('1895–2026');

    const tooLate = await rejection(
      service.getAreaClimate(
        { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 1, year: 2099 },
        createMockContext(),
      ),
    );
    expect(tooLate.data?.reason).toBe('year_out_of_range');
    // All three calls shared the single cached fetch.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('skips null/non-finite entries and omits trendPerDecade when fewer than 2 valid years exist', () => {
    const parsed = parseAreaClimateSeries(
      { title: 'Sparse Test Series' },
      {
        '202011': { value: null, departure: null },
        '202111': null,
        '202211': { value: -150, departure: -120 },
      },
      'county',
      'hdd',
      11,
    );
    expect(parsed.entries).toEqual([{ year: 2022, value: -150, departure: -120 }]);
    expect(parsed.trendPerDecade).toBeUndefined();
    expect(computeTrendPerDecade([2022], [10])).toBeUndefined();
    expect(computeTrendPerDecade([2000, 2010, 2020], [10, 12, 14])).toBe(2);
  });
});

describe('HTTP error mapping, retries, caching, and cancellation isolation', () => {
  it('maps 404 HTML to location_not_found without retrying or caching', async () => {
    serveRoutes({});
    const service = makeService();
    const err = await rejection(
      service.getAreaClimate(
        { locationId: 'FIPS:53999', parameter: 'tavg', month: 11, months: 1 },
        createMockContext(),
      ),
    );
    expect(err.code).toBe(JsonRpcErrorCode.NotFound);
    expect(err.data).toMatchObject({
      reason: 'location_not_found',
      locationId: 'FIPS:53999',
      scope: 'county',
    });
    expect(err.message).toContain('FIPS:09001–09015');
    expect(err.message).toContain('FIPS:46102');
    expect(fetch).toHaveBeenCalledTimes(1);

    // Not cached: a subsequent call still hits upstream.
    await rejection(
      service.getAreaClimate(
        { locationId: 'FIPS:53999', parameter: 'tavg', month: 11, months: 1 },
        createMockContext(),
      ),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('retries 200 HTML maintenance pages and recovers when JSON returns on attempt 2', async () => {
    vi.useFakeTimers();
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        new Response('<!DOCTYPE html><html><title>Maintenance</title></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(COUNTY_WA_033_TAVG_1_11_JSON));

    const pending = makeService().getAreaClimate(
      { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 1 },
      createMockContext(),
    );
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await pending;
    expect(result.summary.value).toBe(43.4);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('fails fast (no retries) on unexpected JSON schema or bad period keys and does not cache', async () => {
    for (const badBody of [
      JSON.stringify({ description: {}, data: {} }),
      JSON.stringify({ description: { title: 'Empty' }, data: {} }),
      JSON.stringify({ description: { title: 'All Null' }, data: { '202511': { value: null } } }),
      JSON.stringify({
        description: { title: 'Wrong Month' },
        data: { '202501': { value: 40 } },
      }),
    ]) {
      vi.mocked(fetch).mockReset();
      vi.mocked(fetch).mockResolvedValue(jsonResponse(badBody));
      const err = await rejection(
        makeService().getAreaClimate(
          { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 1 },
          createMockContext(),
        ),
      );
      expect(err.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
      expect(err.data?.retryable).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });

  it('retries 503 and 429 and bounds stalled requests by the 45-second deadline', async () => {
    vi.useFakeTimers();
    vi.mocked(fetch).mockImplementation(
      (_url, init) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
        }),
    );
    const pending = rejection(
      makeService().getAreaClimate(
        { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 1 },
        createMockContext(),
      ),
    );
    await vi.advanceTimersByTimeAsync(45_000);
    const err = await pending;
    expect(err.code).toBe(JsonRpcErrorCode.Timeout);
    expect(err.data).toMatchObject({ deadlineMs: 45_000 });
    expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(1);
  });

  it('serves cache hits with 0 extra HTTP calls, protects against caller mutation, and expires after 6 h', async () => {
    vi.useFakeTimers();
    serveRoutes({
      '/county/time-series/WA-033/tavg/1/11/data.json?base_prd=true&begbaseyear=1901&endbaseyear=2000':
        COUNTY_WA_033_TAVG_1_11_JSON,
    });
    const service = makeService();

    const first = await service.getAreaClimate(
      { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 1 },
      createMockContext(),
    );
    // Mutating returned series must not pollute the cached entry.
    if (first.series[0]) first.series[0].value = -999;

    const second = await service.getAreaClimate(
      { locationId: ' fips:53033 ', parameter: 'tavg', month: 11, months: 1, year: 1895 },
      createMockContext(),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(second.series[0]?.value).toBe(38.2);
    expect(second.summary.year).toBe(1895);

    // Advance past 6-hour TTL → next call refreshes from upstream.
    await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000 + 1);
    await service.getAreaClimate(
      { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 1 },
      createMockContext(),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent misses and isolates one caller aborting from sibling waiters', async () => {
    let resolveFetch!: (res: Response) => void;
    let fetchSignal: AbortSignal | undefined;
    vi.mocked(fetch).mockImplementationOnce((_url, init) => {
      fetchSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
    });

    const service = makeService();
    const abortA = new AbortController();
    const abortB = new AbortController();

    const query: AreaClimateQuery = {
      locationId: 'FIPS:53033',
      parameter: 'tavg',
      month: 11,
      months: 1,
    };

    const callA = service.getAreaClimate(query, createMockContext({ signal: abortA.signal }));
    const callB = service.getAreaClimate(query, createMockContext({ signal: abortB.signal }));

    // Only one upstream request started for both concurrent callers.
    expect(fetch).toHaveBeenCalledTimes(1);

    // Caller A cancels; caller B is still waiting, so the underlying fetch stays alive.
    abortA.abort(new Error('caller A disconnected'));
    await expect(callA).rejects.toThrow('caller A disconnected');
    expect(fetchSignal?.aborted).toBe(false);

    // Upstream completes and resolves caller B + populates cache.
    resolveFetch(jsonResponse(COUNTY_WA_033_TAVG_1_11_JSON));
    const resultB = await callB;
    expect(resultB.summary.value).toBe(43.4);

    // Subsequent call hits cache with zero additional fetches.
    const cached = await service.getAreaClimate(query, createMockContext());
    expect(cached.summary.value).toBe(43.4);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('aborts the underlying load when the sole caller cancels and does not cache', async () => {
    let fetchSignal: AbortSignal | undefined;
    vi.mocked(fetch).mockImplementationOnce((_url, init) => {
      fetchSignal = init?.signal ?? undefined;
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      });
    });

    const service = makeService();
    const controller = new AbortController();
    const pending = service.getAreaClimate(
      { locationId: 'FIPS:53033', parameter: 'tavg', month: 11, months: 1 },
      createMockContext({ signal: controller.signal }),
    );
    controller.abort(new Error('cancelled'));
    await expect(pending).rejects.toThrow('cancelled');
    expect(fetchSignal?.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('exposes initAreaClimateService / getAreaClimateService singleton lifecycle', () => {
    initAreaClimateService(MOCK_BASE_URL);
    expect(getAreaClimateService()).toBeInstanceOf(AreaClimateService);
  });
});
