/**
 * @fileoverview Characterization and contract tests for #82 `inputAliases` on
 * `noaa_climate_fetch_data`, `noaa_climate_get_normals`, and
 * `noaa_climate_get_daily_summaries`, verifying every alias, `#952` case-folded
 * spelling, lone-string wrap, comma-string rejection, collision, `#65` blank
 * interaction, combined normalization, boundary behavior, and `tools/list`
 * schema invariance.
 * @module tests/tools/input-aliases.test
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noaaClimateFetchData } from '@/mcp-server/tools/definitions/noaa-climate-fetch-data.tool.js';
import { noaaClimateGetDailySummaries } from '@/mcp-server/tools/definitions/noaa-climate-get-daily-summaries.tool.js';
import { noaaClimateGetNormals } from '@/mcp-server/tools/definitions/noaa-climate-get-normals.tool.js';
import { initNormalsService } from '@/services/normals/normals-service.js';
import { allText, firstText } from '../helpers/content.js';
import { contractFailure } from '../helpers/contract-failure.js';

vi.mock('@/services/cdo/cdo-service.js', () => ({
  getCdoService: vi.fn(),
}));

import { getCdoService } from '@/services/cdo/cdo-service.js';

const FETCH_RECORD = {
  date: '2024-10-08T00:00:00',
  datatype: 'TMAX',
  station: 'GHCND:USW00012842',
  value: 29.4,
  attributes: ',,W,2400',
};

const NORMALS_MONTHLY_ROW = [
  {
    STATION: 'USW00024233',
    DATE: '01',
    'MLY-TAVG-NORMAL': '  42.8',
    'MLY-TAVG-NORMAL_ATTRIBUTES': 'S',
    'years_MLY-TAVG-NORMAL': '27',
  },
];

const DAILY_ROW = [
  {
    STATION: 'USW00014732',
    DATE: '2021-02-01',
    TMAX: '   17',
    TMAX_ATTRIBUTES: ',,W,2400',
    PRCP: '  218',
    PRCP_ATTRIBUTES: ',,W,2400',
  },
];

const FETCH_BASE = {
  datasetId: 'GHCND',
  startDate: '2024-10-08',
  endDate: '2024-10-10',
};

const NORMALS_BASE = {
  stationId: 'USW00024233',
  granularity: 'monthly' as const,
};

const DAILY_BASE = {
  stationId: 'USW00014732',
  startDate: '2021-02-01',
  endDate: '2021-02-01',
  datatypeId: ['TMAX'],
};

let fetchDataMock: ReturnType<typeof vi.fn>;

/** Run a tool with untyped wire-level arguments (aliases, form-client blanks, coerced scalars). */
function runRaw(
  def: Parameters<typeof runToolContract>[0],
  input: Record<string, unknown>,
  options?: Parameters<typeof runToolContract>[2],
) {
  return runToolContract(def, input, options);
}

function stubJsonFetch(body: unknown) {
  const fetchMock = vi.fn(async (_input: string | URL | Request) => Response.json(body));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function lastQueryParams(fetchMock: ReturnType<typeof stubJsonFetch>): Record<string, string> {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  return Object.fromEntries(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams);
}

beforeEach(() => {
  initNormalsService();
  fetchDataMock = vi.fn().mockResolvedValue({
    results: [FETCH_RECORD],
    metadata: { resultset: { count: 1, limit: 25, offset: 0 } },
  });
  vi.mocked(getCdoService).mockReturnValue({
    fetchData: fetchDataMock,
  } as unknown as ReturnType<typeof getCdoService>);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('characterization — existing input transformations stay intact', () => {
  it('noaa_climate_fetch_data preserves caseStyleAliases, lone strings, station/date normalization, option repair, and clamping', async () => {
    const result = await runRaw(noaaClimateFetchData, {
      datasetid: 'GHCND',
      start_date: '20241008',
      end_date: '2024-10-10',
      stationid: 'usw00012842',
      locationid: 'FIPS:12',
      datatypeid: 'TMAX',
      units: ' METRIC ',
      limit: 1001,
    });
    expect(result.isError, allText(result.content)).not.toBe(true);
    expect(fetchDataMock).toHaveBeenCalledWith(
      expect.objectContaining({
        datasetid: 'GHCND',
        startdate: '2024-10-08',
        enddate: '2024-10-10',
        stationid: ['GHCND:USW00012842'],
        locationid: ['FIPS:12'],
        datatypeid: ['TMAX'],
        units: 'metric',
        limit: 1000,
      }),
      expect.anything(),
    );
    expect(result.structuredContent).toMatchObject({
      effectiveQuery: expect.stringContaining('stations=[GHCND:USW00012842]'),
      notice: expect.stringContaining('Normalized station IDs'),
    });
    expect(allText(result.content)).toContain('clamped to 1000');
  });

  it('noaa_climate_get_normals preserves caseStyleAliases, lone string datatypeId, GHCN normalization, and option repair', async () => {
    const fetchMock = stubJsonFetch(NORMALS_MONTHLY_ROW);
    const result = await runRaw(noaaClimateGetNormals, {
      station_id: ' ghcnd:usw00024233 ',
      granularity: ' MONTHLY ',
      datatype_id: 'mly-tavg-normal',
    });
    expect(result.isError, allText(result.content)).not.toBe(true);
    expect(lastQueryParams(fetchMock)).toMatchObject({
      stations: 'USW00024233',
      dataTypes: 'MLY-TAVG-NORMAL',
    });
    expect(result.structuredContent).toMatchObject({
      station: 'USW00024233',
      notice: expect.stringContaining('Normalized station ID'),
    });
    expect(firstText(result.content)).toContain('MLY-TAVG-NORMAL');
  });

  it('noaa_climate_get_daily_summaries preserves caseStyleAliases, lone string datatypeId, GHCN normalization, and option repair', async () => {
    const fetchMock = stubJsonFetch(DAILY_ROW);
    const result = await runRaw(noaaClimateGetDailySummaries, {
      station_id: ' ghcnd:usw00014732 ',
      start_date: '2021-02-01',
      end_date: '2021-02-01',
      datatype_id: 'TMAX',
      units: ' METRIC ',
    });
    expect(result.isError, allText(result.content)).not.toBe(true);
    expect(lastQueryParams(fetchMock)).toMatchObject({
      stations: 'USW00014732',
      dataTypes: 'TMAX',
      units: 'metric',
    });
    expect(result.structuredContent).toMatchObject({
      stationId: 'USW00014732',
      units: 'metric',
      notice: expect.stringContaining('Normalized station ID'),
    });
    expect(allText(result.content)).toContain('USW00014732');
  });
});

describe('noaa_climate_fetch_data — #82 inputAliases', () => {
  it.each([
    ['stations (array)', { stations: ['GHCND:USW00012842'] }, { stationid: ['GHCND:USW00012842'] }],
    [
      'stations (lone string)',
      { stations: 'GHCND:USW00012842' },
      { stationid: ['GHCND:USW00012842'] },
    ],
    ['station (array)', { station: ['GHCND:USW00012842'] }, { stationid: ['GHCND:USW00012842'] }],
    [
      'station (lone string)',
      { station: 'GHCND:USW00012842' },
      { stationid: ['GHCND:USW00012842'] },
    ],
    ['dataTypes (array)', { dataTypes: ['TMAX', 'TMIN'] }, { datatypeid: ['TMAX', 'TMIN'] }],
    ['dataTypes (lone string)', { dataTypes: 'TMAX' }, { datatypeid: ['TMAX'] }],
    ['datatypes (folded array)', { datatypes: ['TMAX'] }, { datatypeid: ['TMAX'] }],
    ['datatypes (folded lone string)', { datatypes: 'TMAX' }, { datatypeid: ['TMAX'] }],
    ['data_types (snake-case folded)', { data_types: ['TMAX'] }, { datatypeid: ['TMAX'] }],
    ['DATA_TYPES (upper-case folded)', { DATA_TYPES: 'TMAX' }, { datatypeid: ['TMAX'] }],
    ['datatype (array)', { datatype: ['TMAX'] }, { datatypeid: ['TMAX'] }],
    ['datatype (lone string)', { datatype: 'TMAX' }, { datatypeid: ['TMAX'] }],
    ['data_type (snake-case folded)', { data_type: 'TMAX' }, { datatypeid: ['TMAX'] }],
    [
      'locations (array)',
      { locations: ['FIPS:37', 'ZIP:98101'] },
      { locationid: ['FIPS:37', 'ZIP:98101'] },
    ],
    ['locations (lone string)', { locations: 'FIPS:37' }, { locationid: ['FIPS:37'] }],
  ])('rewrites %s to its canonical CDO parameter', async (_label, extra, expectedParams) => {
    const result = await runRaw(noaaClimateFetchData, { ...FETCH_BASE, ...extra });
    expect(result.isError, allText(result.content)).not.toBe(true);
    expect(fetchDataMock).toHaveBeenCalledWith(
      expect.objectContaining(expectedParams),
      expect.anything(),
    );
    expect(result.structuredContent).toMatchObject({
      results: [expect.objectContaining({ station: 'GHCND:USW00012842', datatype: 'TMAX' })],
    });
    expect(firstText(result.content)).toContain('GHCND:USW00012842');
  });

  it('rewrites dataset to datasetId and rejects array values for dataset', async () => {
    const result = await runRaw(noaaClimateFetchData, {
      dataset: 'GHCND',
      startDate: '2024-10-08',
      endDate: '2024-10-10',
    });
    expect(result.isError, allText(result.content)).not.toBe(true);
    expect(fetchDataMock).toHaveBeenCalledWith(
      expect.objectContaining({ datasetid: 'GHCND' }),
      expect.anything(),
    );

    const failure = await contractFailure(noaaClimateFetchData, {
      dataset: ['GHCND'],
      startDate: '2024-10-08',
      endDate: '2024-10-10',
    });
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(failure.text).toContain('Validated dataset as datasetId.');
  });

  it('routes dataset="daily-summaries" to the handler and fails with declared validation_error', async () => {
    fetchDataMock.mockClear();
    const failure = await contractFailure(noaaClimateFetchData, {
      dataset: 'daily-summaries',
      startDate: '2024-10-08',
      endDate: '2024-10-10',
    });
    expect(failure.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(failure.data.reason).toBe('validation_error');
    expect(failure.message).toContain('Unknown datasetId "daily-summaries"');
    expect(failure.text).toContain('Unknown datasetId "daily-summaries"');
    expect(failure.text).toContain('noaa_climate_list_datasets');
    expect(fetchDataMock).not.toHaveBeenCalled();
  });

  it('keeps singular location rejected as an unrecognized key', async () => {
    const failure = await contractFailure(noaaClimateFetchData, {
      ...FETCH_BASE,
      location: 'FIPS:37',
    });
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(failure.text).toContain('Unrecognized key: "location"');
    expect(fetchDataMock).not.toHaveBeenCalled();
  });

  it.each([
    ['stations', 'GHCND:USW00012842,GHCND:USW00024233', 'stationId'],
    ['station', 'GHCND:USW00012842,GHCND:USW00024233', 'stationId'],
    ['dataTypes', 'TMAX,TMIN', 'datatypeId'],
    ['datatypes', 'TMAX,TMIN', 'datatypeId'],
    ['datatype', 'TMAX,TMIN', 'datatypeId'],
    ['locations', 'FIPS:37,FIPS:53', 'locationId'],
  ] as const)(
    'rejects comma-joined string %s=%j before calling the service',
    async (alias, value, target) => {
      const failure = await contractFailure(noaaClimateFetchData, {
        ...FETCH_BASE,
        [alias]: value,
      });
      expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(failure.text).toContain(target);
      expect(failure.text).toContain(`Validated ${alias} as ${target}.`);
      expect(fetchDataMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['stations + stationId', { stations: ['GHCND:USW00012842'], stationId: ['GHCND:USW00024233'] }],
    ['station + stationId', { station: 'GHCND:USW00012842', stationId: ['GHCND:USW00024233'] }],
    ['stations + station', { stations: ['GHCND:USW00012842'], station: 'GHCND:USW00024233' }],
    [
      'stationId + stations + station',
      {
        stationId: ['GHCND:USW00012842'],
        stations: ['GHCND:USW00024233'],
        station: 'COOP:454769',
      },
    ],
    ['stationId="" + station', { stationId: '', station: 'GHCND:USW00024233' }],
    ['dataTypes + datatypeId', { dataTypes: ['TMAX'], datatypeId: ['TMIN'] }],
    ['dataTypes + datatypes', { dataTypes: ['TMAX'], datatypes: ['TMIN'] }],
    ['dataTypes + datatype', { dataTypes: ['TMAX'], datatype: 'TMIN' }],
    ['locations + locationId', { locations: ['FIPS:37'], locationId: ['FIPS:53'] }],
    ['dataset + datasetId', { dataset: 'GHCND', datasetId: 'GSOM' }],
  ])('rejects alias collision (%s) before calling the service', async (_label, collision) => {
    const failure = await contractFailure(noaaClimateFetchData, { ...FETCH_BASE, ...collision });
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(failure.text).toMatch(/alias(?:es)? of /);
    expect(fetchDataMock).not.toHaveBeenCalled();
  });

  it.each([
    ['stations', 'stationId'],
    ['station', 'stationId'],
    ['dataTypes', 'datatypeId'],
    ['datatypes', 'datatypeId'],
    ['datatype', 'datatypeId'],
    ['locations', 'locationId'],
  ] as const)(
    'treats optional %s="" as unset via #65 blank_as_absent and rejects "   "',
    async (alias, target) => {
      const ok = await runRaw(noaaClimateFetchData, { ...FETCH_BASE, [alias]: '' });
      expect(ok.isError, allText(ok.content)).not.toBe(true);
      const sent = fetchDataMock.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(sent.stationid).toBeUndefined();
      expect(sent.locationid).toBeUndefined();
      expect(sent.datatypeid).toBeUndefined();

      const failure = await contractFailure(noaaClimateFetchData, {
        ...FETCH_BASE,
        [alias]: '   ',
      });
      expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(failure.text).toContain(`Validated ${alias} as ${target}.`);
    },
  );

  it.each(['', '   '])(
    'rejects required dataset=%j before calling the service',
    async (dataset) => {
      const failure = await contractFailure(noaaClimateFetchData, {
        dataset,
        startDate: '2024-10-08',
        endDate: '2024-10-10',
      });
      expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(failure.text).toContain('Validated dataset as datasetId.');
      expect(fetchDataMock).not.toHaveBeenCalled();
    },
  );

  it('combines aliases with station/date normalization, blank_as_absent, string_as_option, clamping, empty, and exhausted boundaries', async () => {
    const combined = await runRaw(noaaClimateFetchData, {
      dataset: 'ghcnd',
      startDate: '20241008',
      endDate: '2024-10-10',
      station: ' usw00012842 ',
      dataTypes: 'TMAX',
      locations: '',
      units: ' METRIC ',
      sortField: '',
      limit: 1001,
    });
    expect(combined.isError, allText(combined.content)).not.toBe(true);
    expect(fetchDataMock).toHaveBeenCalledWith(
      expect.objectContaining({
        datasetid: 'ghcnd',
        startdate: '2024-10-08',
        enddate: '2024-10-10',
        stationid: ['GHCND:USW00012842'],
        locationid: undefined,
        datatypeid: ['TMAX'],
        units: 'metric',
        sortfield: undefined,
        limit: 1000,
      }),
      expect.anything(),
    );
    expect(combined.structuredContent).toMatchObject({
      effectiveQuery: expect.stringContaining('stations=[GHCND:USW00012842]'),
      notice: expect.stringContaining('clamped to 1000'),
    });
    const combinedText = allText(combined.content);
    expect(combinedText).toContain('Normalized station IDs');
    expect(combinedText).toContain('clamped to 1000');

    // Empty result through aliases
    fetchDataMock.mockResolvedValueOnce({
      results: [],
      metadata: { resultset: { count: 0, limit: 25, offset: 0 } },
    });
    const empty = await runRaw(noaaClimateFetchData, {
      dataset: 'GHCND',
      startDate: '2024-10-08',
      endDate: '2024-10-10',
      stations: 'GHCND:USW00012842',
    });
    expect(empty.structuredContent).toMatchObject({ results: [], totalCount: 0 });
    expect(allText(empty.content)).toContain('No observation records');

    // Offset past end through aliases (exhausted boundary)
    fetchDataMock.mockResolvedValueOnce({ results: [] }).mockResolvedValueOnce({
      results: [FETCH_RECORD],
      metadata: { resultset: { count: 5, limit: 1, offset: 0 } },
    });
    const exhausted = await runRaw(noaaClimateFetchData, {
      dataset: 'GHCND',
      startDate: '2024-10-08',
      endDate: '2024-10-10',
      stations: ['GHCND:USW00012842'],
      offset: 50,
    });
    expect(exhausted.structuredContent).toMatchObject({
      results: [],
      totalCount: 5,
      exhausted: true,
    });
    expect(allText(exhausted.content)).toContain('past the end');
  });

  it('rejects invalid station syntax sent via station and stations aliases without calling the service', async () => {
    const loneFailure = await contractFailure(noaaClimateFetchData, {
      ...FETCH_BASE,
      station: 'KATX',
    });
    expect(loneFailure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(loneFailure.text).toContain('Validated station as stationId.');

    const arrayFailure = await contractFailure(noaaClimateFetchData, {
      ...FETCH_BASE,
      stations: ['KATX'],
    });
    expect(arrayFailure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(arrayFailure.text).toContain('GHCND:USW00024233');
    expect(arrayFailure.text).toContain('Validated stations as stationId.');
    expect(fetchDataMock).not.toHaveBeenCalled();
  });
});

describe('noaa_climate_get_normals — #82 inputAliases', () => {
  it.each([
    ['station', { station: 'USW00024233' }, { stations: 'USW00024233' }],
    ['dataTypes (array)', { dataTypes: ['MLY-TAVG-NORMAL'] }, { dataTypes: 'MLY-TAVG-NORMAL' }],
    ['dataTypes (lone string)', { dataTypes: 'MLY-TAVG-NORMAL' }, { dataTypes: 'MLY-TAVG-NORMAL' }],
    [
      'datatypes (folded array)',
      { datatypes: ['MLY-TAVG-NORMAL'] },
      { dataTypes: 'MLY-TAVG-NORMAL' },
    ],
    [
      'datatypes (folded lone string)',
      { datatypes: 'MLY-TAVG-NORMAL' },
      { dataTypes: 'MLY-TAVG-NORMAL' },
    ],
    [
      'data_types (snake-case folded)',
      { data_types: ['MLY-TAVG-NORMAL'] },
      { dataTypes: 'MLY-TAVG-NORMAL' },
    ],
    [
      'DATA_TYPES (upper-case folded)',
      { DATA_TYPES: 'MLY-TAVG-NORMAL' },
      { dataTypes: 'MLY-TAVG-NORMAL' },
    ],
    ['datatype (array)', { datatype: ['MLY-TAVG-NORMAL'] }, { dataTypes: 'MLY-TAVG-NORMAL' }],
    ['datatype (lone string)', { datatype: 'MLY-TAVG-NORMAL' }, { dataTypes: 'MLY-TAVG-NORMAL' }],
    [
      'data_type (snake-case folded)',
      { data_type: 'MLY-TAVG-NORMAL' },
      { dataTypes: 'MLY-TAVG-NORMAL' },
    ],
  ])('rewrites %s to its canonical normals parameter', async (_label, extra, expectedParams) => {
    const fetchMock = stubJsonFetch(NORMALS_MONTHLY_ROW);
    const args: Record<string, unknown> =
      'station' in extra ? { granularity: 'monthly', ...extra } : { ...NORMALS_BASE, ...extra };
    const result = await runRaw(noaaClimateGetNormals, args);
    expect(result.isError, allText(result.content)).not.toBe(true);
    expect(lastQueryParams(fetchMock)).toMatchObject(expectedParams);
    expect(result.structuredContent).toMatchObject({
      station: 'USW00024233',
      results: [expect.objectContaining({ datatype: 'MLY-TAVG-NORMAL', value: 42.8 })],
    });
    expect(firstText(result.content)).toContain('MLY-TAVG-NORMAL');
  });

  it('rejects plural stations on single-station get_normals', async () => {
    const fetchMock = stubJsonFetch(NORMALS_MONTHLY_ROW);
    const failure = await contractFailure(noaaClimateGetNormals, {
      stations: ['USW00024233'],
      granularity: 'monthly',
    });
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(failure.text).toContain('Unrecognized key: "stations"');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects comma-joined dataTypes string on get_normals', async () => {
    const fetchMock = stubJsonFetch(NORMALS_MONTHLY_ROW);
    const failure = await contractFailure(noaaClimateGetNormals, {
      ...NORMALS_BASE,
      dataTypes: 'MLY-TAVG-NORMAL,MLY-TMAX-NORMAL',
    });
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(failure.text).toContain('Validated dataTypes as datatypeId.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['station + stationId', { station: 'USW00024233', stationId: 'USW00014732' }],
    ['stationId="" + station', { stationId: '', station: 'USW00024233' }],
    [
      'dataTypes + datatypeId',
      { ...NORMALS_BASE, dataTypes: ['MLY-TAVG-NORMAL'], datatypeId: ['MLY-TMAX-NORMAL'] },
    ],
    [
      'dataTypes + datatypes',
      { ...NORMALS_BASE, dataTypes: ['MLY-TAVG-NORMAL'], datatypes: ['MLY-TMAX-NORMAL'] },
    ],
    [
      'dataTypes + datatype',
      { ...NORMALS_BASE, dataTypes: ['MLY-TAVG-NORMAL'], datatype: 'MLY-TMAX-NORMAL' },
    ],
    [
      'datatypeId="" + dataTypes',
      { ...NORMALS_BASE, datatypeId: '', dataTypes: ['MLY-TAVG-NORMAL'] },
    ],
  ])('rejects alias collision (%s) on get_normals', async (_label, collision) => {
    const fetchMock = stubJsonFetch(NORMALS_MONTHLY_ROW);
    const failure = await contractFailure(noaaClimateGetNormals, {
      granularity: 'monthly',
      ...collision,
    });
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(failure.text).toMatch(/alias(?:es)? of /);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['dataTypes', 'datatypes', 'datatype'] as const)(
    'treats optional %s="" as unset (granularity defaults) and rejects "   "',
    async (alias) => {
      const fetchMock = stubJsonFetch(NORMALS_MONTHLY_ROW);
      const ok = await runRaw(noaaClimateGetNormals, {
        ...NORMALS_BASE,
        [alias]: '',
      });
      expect(ok.isError, allText(ok.content)).not.toBe(true);
      expect(lastQueryParams(fetchMock).dataTypes).toBe(
        'MLY-TAVG-NORMAL,MLY-TMAX-NORMAL,MLY-TMIN-NORMAL,MLY-PRCP-NORMAL,MLY-SNOW-NORMAL',
      );

      const failure = await contractFailure(noaaClimateGetNormals, {
        ...NORMALS_BASE,
        [alias]: '   ',
      });
      expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(failure.text).toContain(`Validated ${alias} as datatypeId.`);
    },
  );

  it.each(['', '   '])('rejects required station=%j on get_normals', async (station) => {
    const fetchMock = stubJsonFetch(NORMALS_MONTHLY_ROW);
    const failure = await contractFailure(noaaClimateGetNormals, {
      station,
      granularity: 'monthly',
    });
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(failure.text).toContain('Validated station as stationId.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('combines aliases with GHCN normalization, mixed-case preservation, blank_as_absent, datatype cap, empty, exhausted, and prefix validation', async () => {
    const fetchMock = stubJsonFetch(NORMALS_MONTHLY_ROW);
    const combined = await runRaw(noaaClimateGetNormals, {
      station: ' ghcnd:usw00024233 ',
      granularity: ' MONTHLY ',
      dataTypes: [' mly-tavg-normal ', 'MLY-TAVG-NORMAL'],
      month: '',
    });
    expect(combined.isError, allText(combined.content)).not.toBe(true);
    expect(lastQueryParams(fetchMock)).toMatchObject({
      stations: 'USW00024233',
      dataTypes: 'MLY-TAVG-NORMAL',
    });
    expect(combined.structuredContent).toMatchObject({
      station: 'USW00024233',
      notice: expect.stringContaining('Normalized station ID'),
    });
    expect(allText(combined.content)).toContain('Normalized station ID');

    // Mixed-case legacy station ID preserved through `station` alias
    const mixedFetch = stubJsonFetch([]);
    const mixed = await runRaw(noaaClimateGetNormals, {
      station: 'GHCND:US10adam002',
      granularity: 'monthly',
    });
    expect(mixed.isError, allText(mixed.content)).not.toBe(true);
    expect(lastQueryParams(mixedFetch).stations).toBe('US10adam002');
    expect(mixed.structuredContent).toMatchObject({
      station: 'US10adam002',
      results: [],
      totalCount: 0,
    });
    expect(allText(mixed.content)).toContain('No 1991–2020 normals');

    // >50 distinct IDs via `dataTypes` hits the 50-ID cap and surfaces omittedDatatypeIds + exhausted offset
    const capFetch = stubJsonFetch(NORMALS_MONTHLY_ROW);
    const ids = ['MLY-TAVG-NORMAL', ...Array.from({ length: 52 }, (_, i) => `MLY-EXTRA-${i}`)];
    const capped = await runRaw(noaaClimateGetNormals, {
      station: 'USW00024233',
      granularity: 'monthly',
      dataTypes: ids,
      offset: 5,
    });
    expect(capped.isError, allText(capped.content)).not.toBe(true);
    expect(lastQueryParams(capFetch).dataTypes?.split(',')).toHaveLength(50);
    expect(capped.structuredContent).toMatchObject({
      omittedDatatypeIds: ['MLY-EXTRA-49', 'MLY-EXTRA-50', 'MLY-EXTRA-51'],
      exhausted: true,
    });
    const cappedText = allText(capped.content);
    expect(cappedText).toContain('MLY-EXTRA-51');
    expect(cappedText).toContain('past the end');

    // Invalid prefix via `datatype` alias hits declared validation_error before any request
    const prefixFetch = stubJsonFetch(NORMALS_MONTHLY_ROW);
    const wrongPrefix = await contractFailure(noaaClimateGetNormals, {
      station: 'USW00024233',
      granularity: 'monthly',
      datatype: 'DLY-TAVG-NORMAL',
    });
    expect(wrongPrefix.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(wrongPrefix.data.reason).toBe('validation_error');
    expect(wrongPrefix.text).toContain('DLY-TAVG-NORMAL is not a monthly normals datatype');
    expect(prefixFetch).not.toHaveBeenCalled();
  });
});

describe('noaa_climate_get_daily_summaries — #82 inputAliases', () => {
  it.each([
    [
      'station',
      { station: 'USW00014732', datatypeId: ['TMAX'] },
      { stations: 'USW00014732', dataTypes: 'TMAX' },
    ],
    [
      'dataTypes (array)',
      { stationId: 'USW00014732', dataTypes: ['TMAX', 'PRCP'] },
      { dataTypes: 'TMAX,PRCP' },
    ],
    [
      'dataTypes (lone string)',
      { stationId: 'USW00014732', dataTypes: 'TMAX' },
      { dataTypes: 'TMAX' },
    ],
    [
      'datatypes (folded array)',
      { stationId: 'USW00014732', datatypes: ['TMAX'] },
      { dataTypes: 'TMAX' },
    ],
    [
      'datatypes (folded lone string)',
      { stationId: 'USW00014732', datatypes: 'TMAX' },
      { dataTypes: 'TMAX' },
    ],
    [
      'data_types (snake-case folded)',
      { stationId: 'USW00014732', data_types: ['TMAX'] },
      { dataTypes: 'TMAX' },
    ],
    [
      'DATA_TYPES (upper-case folded)',
      { stationId: 'USW00014732', DATA_TYPES: 'TMAX' },
      { dataTypes: 'TMAX' },
    ],
    ['datatype (array)', { stationId: 'USW00014732', datatype: ['TMAX'] }, { dataTypes: 'TMAX' }],
    [
      'datatype (lone string)',
      { stationId: 'USW00014732', datatype: 'TMAX' },
      { dataTypes: 'TMAX' },
    ],
    [
      'data_type (snake-case folded)',
      { stationId: 'USW00014732', data_type: 'TMAX' },
      { dataTypes: 'TMAX' },
    ],
  ])(
    'rewrites %s to its canonical daily-summaries parameter',
    async (_label, extra, expectedParams) => {
      const fetchMock = stubJsonFetch(DAILY_ROW);
      const result = await runRaw(noaaClimateGetDailySummaries, {
        startDate: '2021-02-01',
        endDate: '2021-02-01',
        ...extra,
      });
      expect(result.isError, allText(result.content)).not.toBe(true);
      expect(lastQueryParams(fetchMock)).toMatchObject(expectedParams);
      expect(result.structuredContent).toMatchObject({
        stationId: 'USW00014732',
        results: [
          expect.objectContaining({
            date: '2021-02-01',
            TMAX: expect.objectContaining({ value: 17 }),
          }),
        ],
      });
      expect(firstText(result.content)).toContain('USW00014732');
    },
  );

  it('rejects plural stations on single-station get_daily_summaries', async () => {
    const fetchMock = stubJsonFetch(DAILY_ROW);
    const failure = await contractFailure(noaaClimateGetDailySummaries, {
      stations: ['USW00014732'],
      startDate: '2021-02-01',
      endDate: '2021-02-01',
      datatypeId: ['TMAX'],
    });
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(failure.text).toContain('Unrecognized key: "stations"');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects comma-joined dataTypes string on get_daily_summaries', async () => {
    const fetchMock = stubJsonFetch(DAILY_ROW);
    const failure = await contractFailure(noaaClimateGetDailySummaries, {
      stationId: 'USW00014732',
      startDate: '2021-02-01',
      endDate: '2021-02-01',
      dataTypes: 'TMAX,TMIN',
    });
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(failure.text).toContain('Validated dataTypes as datatypeId.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      'station + stationId',
      { station: 'USW00014732', stationId: 'USW00024233', datatypeId: ['TMAX'] },
    ],
    ['stationId="" + station', { stationId: '', station: 'USW00014732', datatypeId: ['TMAX'] }],
    [
      'dataTypes + datatypeId',
      { stationId: 'USW00014732', dataTypes: ['TMAX'], datatypeId: ['PRCP'] },
    ],
    [
      'dataTypes + datatypes',
      { stationId: 'USW00014732', dataTypes: ['TMAX'], datatypes: ['PRCP'] },
    ],
    ['dataTypes + datatype', { stationId: 'USW00014732', dataTypes: ['TMAX'], datatype: 'PRCP' }],
    ['datatypeId="" + datatype', { stationId: 'USW00014732', datatypeId: '', datatype: 'TMAX' }],
  ])('rejects alias collision (%s) on get_daily_summaries', async (_label, collision) => {
    const fetchMock = stubJsonFetch(DAILY_ROW);
    const failure = await contractFailure(noaaClimateGetDailySummaries, {
      startDate: '2021-02-01',
      endDate: '2021-02-01',
      ...collision,
    });
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(failure.text).toMatch(/alias(?:es)? of /);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['station', 'station', 'stationId', { station: '', datatypeId: ['TMAX'] }],
    ['station whitespace', 'station', 'stationId', { station: '   ', datatypeId: ['TMAX'] }],
    ['dataTypes', 'dataTypes', 'datatypeId', { stationId: 'USW00014732', dataTypes: '' }],
    [
      'dataTypes whitespace',
      'dataTypes',
      'datatypeId',
      { stationId: 'USW00014732', dataTypes: '   ' },
    ],
    ['datatypes', 'datatypes', 'datatypeId', { stationId: 'USW00014732', datatypes: '' }],
    ['datatype', 'datatype', 'datatypeId', { stationId: 'USW00014732', datatype: '' }],
    [
      'datatype whitespace',
      'datatype',
      'datatypeId',
      { stationId: 'USW00014732', datatype: '   ' },
    ],
  ] as const)(
    'rejects blank/whitespace on required aliased %s',
    async (_label, alias, target, args) => {
      const fetchMock = stubJsonFetch(DAILY_ROW);
      const failure = await contractFailure(noaaClimateGetDailySummaries, {
        startDate: '2021-02-01',
        endDate: '2021-02-01',
        ...args,
      });
      expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(failure.text).toContain(`Validated ${alias} as ${target}.`);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('matches canonical one-pass repair boundary on datatype: lone uppercase and lowercase array pass, lone lowercase rejects', async () => {
    const fetchMock = stubJsonFetch(DAILY_ROW);
    const lowerArray = await runRaw(noaaClimateGetDailySummaries, {
      station: 'USW00014732',
      startDate: '2021-02-01',
      endDate: '2021-02-01',
      datatype: ['tmax'],
    });
    expect(lowerArray.isError, allText(lowerArray.content)).not.toBe(true);
    expect(lastQueryParams(fetchMock).dataTypes).toBe('TMAX');

    // Neither canonical datatypeId:"tmax" nor alias datatype:"tmax" stacks string_as_array + string_as_option
    const canonicalFail = await contractFailure(noaaClimateGetDailySummaries, {
      ...DAILY_BASE,
      datatypeId: 'tmax',
    });
    const aliasFail = await contractFailure(noaaClimateGetDailySummaries, {
      stationId: 'USW00014732',
      startDate: '2021-02-01',
      endDate: '2021-02-01',
      datatype: 'tmax',
    });
    expect(canonicalFail.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(aliasFail.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(aliasFail.text).toContain('Validated datatype as datatypeId.');
  });

  it('combines aliases with GHCN normalization, string_as_option, blank_as_absent, clamping, empty, exhausted, and invalid-element boundaries', async () => {
    const fetchMock = stubJsonFetch(DAILY_ROW);
    const combined = await runRaw(noaaClimateGetDailySummaries, {
      station: ' ghcnd:usw00014732 ',
      startDate: '2021-02-01',
      endDate: '2021-02-01',
      dataTypes: [' tmax ', 'TMAX', 'prcp'],
      units: '',
      limit: 1001,
    });
    expect(combined.isError, allText(combined.content)).not.toBe(true);
    expect(lastQueryParams(fetchMock)).toEqual({
      dataset: 'daily-summaries',
      stations: 'USW00014732',
      dataTypes: 'TMAX,PRCP',
      startDate: '2021-02-01',
      endDate: '2021-02-01',
      includeAttributes: 'true',
      format: 'json',
    });
    expect(combined.structuredContent).toMatchObject({
      stationId: 'USW00014732',
      units: 'native',
      limit: 1000,
      notice: expect.stringContaining('clamped to 1000'),
    });
    const combinedText = allText(combined.content);
    expect(combinedText).toContain('Normalized station ID');
    expect(combinedText).toContain('clamped to 1000');

    // Empty series boundary
    stubJsonFetch([]);
    const empty = await runRaw(noaaClimateGetDailySummaries, {
      station: 'USW00014732',
      startDate: '2021-02-01',
      endDate: '2021-02-01',
      datatype: 'TMAX',
    });
    expect(empty.structuredContent).toMatchObject({ results: [], totalCount: 0 });
    expect(allText(empty.content)).toContain('No daily summaries');

    // Exhausted offset boundary
    stubJsonFetch(DAILY_ROW);
    const exhausted = await runRaw(noaaClimateGetDailySummaries, {
      station: 'USW00014732',
      startDate: '2021-02-01',
      endDate: '2021-02-01',
      datatype: 'TMAX',
      offset: 5,
    });
    expect(exhausted.structuredContent).toMatchObject({
      results: [],
      totalCount: 1,
      exhausted: true,
    });
    expect(allText(exhausted.content)).toContain('Reset offset');

    // Invalid element via alias reports both field error and alias rewrite
    const badElem = await contractFailure(noaaClimateGetDailySummaries, {
      station: 'USW00014732',
      startDate: '2021-02-01',
      endDate: '2021-02-01',
      datatype: ['BAD'],
    });
    expect(badElem.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(badElem.text).toContain('datatypeId');
    expect(badElem.text).toContain('Validated station as stationId and datatype as datatypeId.');
  });
});

describe('NOAA_CLAMP_LIMITS=false combined with aliases', () => {
  it('enforces strict schema ceilings when aliased inputs exceed limits', async () => {
    vi.resetModules();
    vi.stubEnv('NOAA_CLAMP_LIMITS', 'false');
    const fetchMock = stubJsonFetch([]);

    const [
      { noaaClimateFetchData: strictFetch },
      { noaaClimateGetNormals: strictNormals },
      { noaaClimateGetDailySummaries: strictDaily },
    ] = await Promise.all([
      import('@/mcp-server/tools/definitions/noaa-climate-fetch-data.tool.js'),
      import('@/mcp-server/tools/definitions/noaa-climate-get-normals.tool.js'),
      import('@/mcp-server/tools/definitions/noaa-climate-get-daily-summaries.tool.js'),
    ]);

    const fetchOver = await contractFailure(strictFetch, {
      dataset: 'GHCND',
      startDate: '2024-10-08',
      endDate: '2024-10-10',
      station: 'USW00012842',
      limit: 1001,
    });
    expect(fetchOver.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(fetchOver.text).toContain('limit');

    const normalsOver = await contractFailure(strictNormals, {
      station: 'USW00024233',
      granularity: 'monthly',
      dataTypes: Array.from({ length: 51 }, (_, i) => `MLY-TEST-${i}`),
    });
    expect(normalsOver.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(normalsOver.text).toContain('at most 50 datatypes');
    expect(normalsOver.text).toContain(
      'Validated station as stationId and dataTypes as datatypeId.',
    );

    const dailyOver = await contractFailure(strictDaily, {
      station: 'USW00014732',
      startDate: '2021-02-01',
      endDate: '2021-02-01',
      datatype: 'TMAX',
      limit: 1001,
    });
    expect(dailyOver.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(dailyOver.text).toContain('limit');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('tools/list JSON Schema invariance under inputAliases', () => {
  it.each([
    [
      'noaa_climate_fetch_data',
      noaaClimateFetchData,
      ['stations', 'station', 'dataTypes', 'datatypes', 'datatype', 'locations', 'dataset'],
    ],
    [
      'noaa_climate_get_normals',
      noaaClimateGetNormals,
      ['station', 'stations', 'dataTypes', 'datatypes', 'datatype'],
    ],
    [
      'noaa_climate_get_daily_summaries',
      noaaClimateGetDailySummaries,
      ['station', 'stations', 'dataTypes', 'datatypes', 'datatype'],
    ],
  ] as const)(
    '%s advertises no alias keys and preserves byte-identical inputSchema',
    (_name, def, aliases) => {
      const advertised = z.toJSONSchema(def.input, { io: 'input' });
      const properties = (advertised.properties ?? {}) as Record<string, unknown>;
      const required = (advertised.required ?? []) as string[];
      for (const alias of aliases) {
        expect(properties).not.toHaveProperty(alias);
        expect(required).not.toContain(alias);
      }
      const baseline = tool(def.name, {
        description: def.description,
        input: def.input,
        output: def.output,
        handler: () => {
          throw new Error('unused');
        },
      });
      expect(JSON.stringify(advertised)).toBe(
        JSON.stringify(z.toJSONSchema(baseline.input, { io: 'input' })),
      );
    },
  );
});
