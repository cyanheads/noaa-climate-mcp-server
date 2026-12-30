/**
 * @fileoverview Cross-tool input-validation tests — date shape, calendar validity,
 * and non-empty scalar/array identifier filters, plus the handler-level
 * startDate > endDate rule on noaa_climate_fetch_data.
 * @module tests/tools/validation-schemas.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noaaClimateDataframeDescribe } from '@/mcp-server/tools/definitions/noaa-climate-dataframe-describe.tool.js';
import { noaaClimateDataframeDrop } from '@/mcp-server/tools/definitions/noaa-climate-dataframe-drop.tool.js';
import { noaaClimateDataframeQuery } from '@/mcp-server/tools/definitions/noaa-climate-dataframe-query.tool.js';
import { noaaClimateFetchData } from '@/mcp-server/tools/definitions/noaa-climate-fetch-data.tool.js';
import { noaaClimateFindLocations } from '@/mcp-server/tools/definitions/noaa-climate-find-locations.tool.js';
import { noaaClimateFindStations } from '@/mcp-server/tools/definitions/noaa-climate-find-stations.tool.js';
import { noaaClimateGetBillionDollarDisasters } from '@/mcp-server/tools/definitions/noaa-climate-get-billion-dollar-disasters.tool.js';
import { noaaClimateGetDailySummaries } from '@/mcp-server/tools/definitions/noaa-climate-get-daily-summaries.tool.js';
import { noaaClimateGetNormals } from '@/mcp-server/tools/definitions/noaa-climate-get-normals.tool.js';
import { noaaClimateGetStation } from '@/mcp-server/tools/definitions/noaa-climate-get-station.tool.js';
import { noaaClimateListDataCategories } from '@/mcp-server/tools/definitions/noaa-climate-list-data-categories.tool.js';
import { noaaClimateListDataTypes } from '@/mcp-server/tools/definitions/noaa-climate-list-data-types.tool.js';
import { noaaClimateListDatasets } from '@/mcp-server/tools/definitions/noaa-climate-list-datasets.tool.js';
import { noaaClimateListLocationCategories } from '@/mcp-server/tools/definitions/noaa-climate-list-location-categories.tool.js';
import { noaaClimateSearchStormEvents } from '@/mcp-server/tools/definitions/noaa-climate-search-storm-events.tool.js';
import { initNormalsService } from '@/services/normals/normals-service.js';
import { allText } from '../helpers/content.js';
import { contractFailure } from '../helpers/contract-failure.js';

vi.mock('@/services/cdo/cdo-service.js', () => ({
  getCdoService: vi.fn(),
}));
vi.mock('@/services/storm-events/storm-events-service.js', () => ({
  getStormEventsService: vi.fn(),
}));
vi.mock('@/services/billion-dollar-disasters/billion-dollar-disasters-service.js', () => ({
  getBillionDollarDisastersService: vi.fn(),
}));

import { getBillionDollarDisastersService } from '@/services/billion-dollar-disasters/billion-dollar-disasters-service.js';
import { getCdoService } from '@/services/cdo/cdo-service.js';
import { getStormEventsService } from '@/services/storm-events/storm-events-service.js';

/**
 * Date forms NOAA CDO accepts and answers correctly — verified live against the
 * /data endpoint. Narrowing the schema past these would reject working input.
 */
const ACCEPTED_DATES = [
  '2024-07-01',
  '2024-07-01T00:00:00',
  '2024-07-01T12:30:45',
  '2024-07-01T00:00:00.0',
  '2024-07-01T00:00:00.000',
  '2024-07-01T00:00:00.123456',
  // Compact form — accepted on all six CDO endpoints.
  '20240701',
  // Unpadded month/day — accepted on every endpoint except /data, which
  // answers 400. That 400 surfaces through the validation_error remap rather
  // than being pre-empted with a per-endpoint schema.
  '2024-7-1',
  '2024-07-1',
  '2024-7-01',
];

/** Date forms CDO rejects (HTTP 400/500) or silently ignores — reject locally instead. */
const REJECTED_DATES = [
  'not-a-date',
  '',
  '2024-13-01',
  '2024-02-30',
  '2024-06-31',
  '20241301',
  '20240230',
  '20230229',
  '2024-13-1',
  '2024-2-30',
  '2024-07-01T00:00',
  '2024-07-01 00:00:00',
  '2024/07/01',
];

/** Tools carrying optional startDate/endDate filters. */
const DATE_FILTER_TOOLS = [
  ['noaa_climate_list_datasets', noaaClimateListDatasets],
  ['noaa_climate_list_data_categories', noaaClimateListDataCategories],
  ['noaa_climate_list_data_types', noaaClimateListDataTypes],
  ['noaa_climate_find_locations', noaaClimateFindLocations],
  ['noaa_climate_find_stations', noaaClimateFindStations],
] as const;

beforeEach(() => {
  initNormalsService();
  const empty = vi.fn().mockResolvedValue({ results: [] });
  vi.mocked(getCdoService).mockReturnValue({
    listDatasets: empty,
    listDataCategories: empty,
    listDataTypes: empty,
    listLocationCategories: empty,
    findLocations: empty,
    findStations: empty,
    getStation: vi.fn().mockResolvedValue({ id: 'GHCND:USW00024233', name: 'Seattle' }),
    fetchData: vi.fn().mockResolvedValue({
      results: [],
      metadata: { resultset: { count: 0, limit: 25, offset: 0 } },
    }),
  } as unknown as ReturnType<typeof getCdoService>);
  vi.mocked(getStormEventsService).mockReturnValue({
    search: vi.fn().mockResolvedValue({
      events: [],
      totalCount: 0,
      scannedRowCount: 0,
      sourceFile: 'StormEvents_details-ftp_v1.0_d2024_c20260728.csv.gz',
      excludedUnknownDamage: 0,
      eventTypesInYear: ['Tornado'],
      statesInYear: ['FLORIDA'],
    }),
  } as unknown as ReturnType<typeof getStormEventsService>);
  vi.mocked(getBillionDollarDisastersService).mockReturnValue({
    searchEvents: vi.fn().mockResolvedValue({
      sourceFile: 'events-US.csv',
      declaredCostUnit: 'millions of dollars',
      firstYear: 1980,
      lastYear: 2024,
      disasters: [],
      totalCount: 0,
      disasterTypesInFile: ['Drought'],
    }),
    searchSummaries: vi.fn().mockResolvedValue({
      sourceFile: 'time-series-US.csv',
      declaredCostUnit: 'billions of dollars',
      firstYear: 1980,
      lastYear: 2024,
      summaries: [],
      totalCount: 0,
    }),
  } as unknown as ReturnType<typeof getBillionDollarDisastersService>);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.each(DATE_FILTER_TOOLS)('%s — date filter validation', (_name, def) => {
  it.each([
    ['2024-12-31', '2024-01-01'],
    ['20240101', '2023-12-31'],
    ['2024-1-1T00:00:00.001', '20240101'],
    ['2024-12-31T12:00:00.0002', '2024-12-31T12:00:00.0001'],
    ['2024-12-31T12:00:00.0001', '2024-12-31T12:00:00'],
    ['2024-12-31T00:00:00.0001', '2024-12-31'],
    ['2024-12-31T00:00:00.0001', '20241231'],
    ['2024-7-1T00:00:00.0001', '2024-7-1'],
    ['2024-12-31T12:00:00.000000002', '2024-12-31T12:00:00.000000001'],
    ['2024-12-31T12:00:00.1234567891', '2024-12-31T12:00:00.1234567890'],
  ])('rejects reversed %s through %s before service access', async (startDate, endDate) => {
    vi.mocked(getCdoService).mockClear();
    const result = await runToolContract(def, { startDate, endDate });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'validation_error',
          startDate,
          endDate,
          recovery: { hint: expect.stringContaining('Swap') },
        },
      },
    });
    const content = JSON.stringify(result.content);
    expect(content).toContain(startDate);
    expect(content).toContain(endDate);
    expect(content).toContain('Swap');
    expect(getCdoService).not.toHaveBeenCalled();
  });
  it.each([
    { startDate: '20240101', endDate: '2024-1-1T00:00:00.000' },
    { startDate: '2024-1-1T00:00:00.0000', endDate: '20240101' },
    { startDate: '2024-12-31T12:00:00.1000', endDate: '2024-12-31T12:00:00.1' },
    { startDate: '2024-12-31T12:00:00.0001', endDate: '2024-12-31T12:00:00.0001' },
    { startDate: '2024-12-31T12:00:00.0001', endDate: '2024-12-31T12:00:00.0002' },
    { startDate: '2024-12-31T12:00:00.000000001', endDate: '2024-12-31T12:00:00.000000002' },
    { startDate: '2024-1-1', endDate: '20240102' },
    { startDate: '20240101' },
    { endDate: '2024-1-1' },
  ])('preserves valid discovery dates %j', async (args) => {
    const fetchPage = vi.fn().mockResolvedValue({ results: [] });
    vi.mocked(getCdoService).mockReturnValue({
      listDatasets: fetchPage,
      listDataCategories: fetchPage,
      listDataTypes: fetchPage,
      findLocations: fetchPage,
      findStations: fetchPage,
    } as unknown as ReturnType<typeof getCdoService>);
    const result = await runToolContract(def, args);
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ results: [], totalCount: 0 });
    expect(JSON.stringify(result.content)).toContain('No records on this page');
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });
  it.each(ACCEPTED_DATES)('accepts startDate=%s', (date) => {
    expect(() => def.input.parse({ startDate: date })).not.toThrow();
  });

  it.each(ACCEPTED_DATES)('accepts endDate=%s', (date) => {
    expect(() => def.input.parse({ endDate: date })).not.toThrow();
  });

  it.each(REJECTED_DATES)('rejects startDate=%j', (date) => {
    expect(() => def.input.parse({ startDate: date })).toThrow();
  });

  it.each(REJECTED_DATES)('rejects endDate=%j', (date) => {
    expect(() => def.input.parse({ endDate: date })).toThrow();
  });
});

describe('noaa_climate_fetch_data — date filter validation', () => {
  const base = { datasetId: 'GHCND', startDate: '2024-07-01', endDate: '2024-07-07' };

  it.each(ACCEPTED_DATES)('accepts startDate=%s', (date) => {
    expect(() =>
      noaaClimateFetchData.input.parse({ ...base, startDate: date, endDate: '2024-12-31' }),
    ).not.toThrow();
  });

  it.each(REJECTED_DATES)('rejects startDate=%j', (date) => {
    expect(() => noaaClimateFetchData.input.parse({ ...base, startDate: date })).toThrow();
  });

  it.each(REJECTED_DATES)('rejects endDate=%j', (date) => {
    expect(() => noaaClimateFetchData.input.parse({ ...base, endDate: date })).toThrow();
  });

  it('requires startDate and endDate', () => {
    expect(() => noaaClimateFetchData.input.parse({ datasetId: 'GHCND' })).toThrow();
  });
});

describe('scalar identifier filters reject empty and whitespace-only values', () => {
  it.each([
    [noaaClimateListDatasets, 'listDatasets'],
    [noaaClimateListDataCategories, 'listDataCategories'],
    [noaaClimateListDataTypes, 'listDataTypes'],
  ] as const)('canonicalizes station aliases through $1', async (def, method) => {
    const result = await runToolContract(def, { stationId: ' usw00024233 ', limit: 1001 });
    expect(result.isError).not.toBe(true);
    expect(vi.mocked(getCdoService)()[method]).toHaveBeenCalledWith(
      expect.objectContaining({ stationid: 'GHCND:USW00024233' }),
      expect.anything(),
    );
    expect(result.structuredContent).toMatchObject({
      notice: expect.stringContaining('GHCND:USW00024233'),
    });
    expect(JSON.stringify(result.content)).toContain('GHCND:USW00024233');
    expect(JSON.stringify(result.content)).toContain('clamped');
    const canonical = await runToolContract(def, { stationId: 'GHCND:USW00024233' });
    expect(JSON.stringify(canonical.structuredContent)).not.toContain('Normalized');
  });

  it('canonicalizes all fetch-data station aliases and effective query', async () => {
    const result = await runToolContract(noaaClimateFetchData, {
      datasetId: 'GHCND',
      startDate: '20240101',
      endDate: '20240101',
      stationId: ['usw00024233', ' coop:454769 ', 'nexrad:katx', 'rare:abc'],
    });
    expect(vi.mocked(getCdoService)().fetchData).toHaveBeenCalledWith(
      expect.objectContaining({
        stationid: ['GHCND:USW00024233', 'COOP:454769', 'NEXRAD:KATX', 'RARE:ABC'],
      }),
      expect.anything(),
    );
    expect(result.structuredContent).toMatchObject({
      effectiveQuery: expect.stringContaining('GHCND:USW00024233'),
      notice: expect.stringContaining('Normalized'),
    });
    expect(JSON.stringify(result.content)).toContain('Normalized');
    const canonical = await runToolContract(noaaClimateFetchData, {
      datasetId: 'GHCND',
      startDate: '20240101',
      endDate: '20240101',
      stationId: ['GHCND:USW00024233'],
      units: 'metric',
    });
    expect(JSON.stringify(canonical.structuredContent)).not.toContain('Normalized');
  });

  it('normalizes station-detail aliases and discloses them on both surfaces', async () => {
    const getStation = vi.fn().mockResolvedValue({ id: 'GHCND:USW00024233', name: 'Seattle' });
    vi.mocked(getCdoService).mockReturnValue({ getStation } as unknown as ReturnType<
      typeof getCdoService
    >);
    const result = await runToolContract(noaaClimateGetStation, { stationId: ' usw00024233 ' });
    expect(getStation).toHaveBeenCalledWith('GHCND:USW00024233', expect.anything());
    expect(result.structuredContent).toMatchObject({
      id: 'GHCND:USW00024233',
      notice: expect.stringContaining('Normalized'),
    });
    expect(JSON.stringify(result.content)).toContain('Normalized');
    const canonical = await runToolContract(noaaClimateGetStation, {
      stationId: 'GHCND:USW00024233',
    });
    expect(canonical.structuredContent).not.toHaveProperty('notice');
  });

  it('advertises actionable invalid station syntax on both surfaces without service access', async () => {
    vi.mocked(getCdoService).mockClear();
    const result = await runToolContract(noaaClimateFetchData, {
      datasetId: 'GHCND',
      startDate: '20240101',
      endDate: '20240101',
      stationId: ['GHCND:USW00024233', 'KATX'],
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { code: -32602 } });
    for (const example of ['GHCND:USW00024233', 'COOP:454769', 'NEXRAD:KATX']) {
      expect(JSON.stringify(result.structuredContent)).toContain(example);
      expect(JSON.stringify(result.content)).toContain(example);
    }
    expect(getCdoService).not.toHaveBeenCalled();
  });
  const cases = [
    ['noaa_climate_list_data_categories.datasetId', noaaClimateListDataCategories, 'datasetId'],
    ['noaa_climate_list_data_categories.locationId', noaaClimateListDataCategories, 'locationId'],
    ['noaa_climate_list_data_categories.stationId', noaaClimateListDataCategories, 'stationId'],
    ['noaa_climate_list_data_types.datasetId', noaaClimateListDataTypes, 'datasetId'],
    ['noaa_climate_list_data_types.datacategoryId', noaaClimateListDataTypes, 'datacategoryId'],
    ['noaa_climate_list_data_types.locationId', noaaClimateListDataTypes, 'locationId'],
    ['noaa_climate_list_data_types.stationId', noaaClimateListDataTypes, 'stationId'],
    ['noaa_climate_list_datasets.locationId', noaaClimateListDatasets, 'locationId'],
    ['noaa_climate_list_datasets.stationId', noaaClimateListDatasets, 'stationId'],
    [
      'noaa_climate_find_locations.locationCategoryId',
      noaaClimateFindLocations,
      'locationCategoryId',
    ],
    ['noaa_climate_find_locations.datasetId', noaaClimateFindLocations, 'datasetId'],
    ['noaa_climate_find_locations.datacategoryId', noaaClimateFindLocations, 'datacategoryId'],
    ['noaa_climate_find_stations.locationId', noaaClimateFindStations, 'locationId'],
    ['noaa_climate_find_stations.datasetId', noaaClimateFindStations, 'datasetId'],
    ['noaa_climate_find_stations.datacategoryId', noaaClimateFindStations, 'datacategoryId'],
    ['noaa_climate_find_stations.extent', noaaClimateFindStations, 'extent'],
  ] as const;

  it.each(cases)('%s rejects an empty string', (_label, def, field) => {
    expect(() => def.input.parse({ [field]: '' })).toThrow();
  });

  it.each(cases)('%s rejects a whitespace-only string', (_label, def, field) => {
    expect(() => def.input.parse({ [field]: '   ' })).toThrow();
  });

  it.each(cases)('%s accepts a real identifier unmodified', (_label, def, field) => {
    const value = field === 'extent' ? '47.5,-122.4,47.7,-122.1' : 'GHCND:USC00450974';
    const parsed = def.input.parse({ [field]: value }) as Record<string, unknown>;
    expect(parsed[field]).toBe(value);
  });

  it('noaa_climate_get_station.stationId already rejects empty (reference pattern)', () => {
    expect(() => noaaClimateGetStation.input.parse({ stationId: '' })).toThrow();
    expect(() => noaaClimateGetStation.input.parse({ stationId: '  ' })).toThrow();
  });
});

describe('array identifier filters reject empty arrays and blank entries', () => {
  const cases = [
    ['noaa_climate_list_datasets.datatypeId', noaaClimateListDatasets, 'datatypeId'],
    ['noaa_climate_find_stations.datatypeId', noaaClimateFindStations, 'datatypeId'],
    ['noaa_climate_fetch_data.stationId', noaaClimateFetchData, 'stationId'],
    ['noaa_climate_fetch_data.locationId', noaaClimateFetchData, 'locationId'],
    ['noaa_climate_fetch_data.datatypeId', noaaClimateFetchData, 'datatypeId'],
  ] as const;

  const base = { datasetId: 'GHCND', startDate: '2024-07-01', endDate: '2024-07-07' };
  const requiredInput = (def: (typeof cases)[number][1]) =>
    def === noaaClimateFetchData ? base : {};

  it.each(cases)('%s rejects an empty array', (_label, def, field) => {
    expect(() => def.input.parse({ ...requiredInput(def), [field]: [] })).toThrow();
  });

  it.each(cases)('%s rejects an empty-string entry', (_label, def, field) => {
    expect(() => def.input.parse({ ...requiredInput(def), [field]: [''] })).toThrow();
  });

  it.each(cases)('%s rejects a whitespace-only entry', (_label, def, field) => {
    expect(() => def.input.parse({ ...requiredInput(def), [field]: ['  '] })).toThrow();
  });

  it.each(cases)('%s rejects a blank entry mixed with a valid one', (_label, def, field) => {
    expect(() => def.input.parse({ ...requiredInput(def), [field]: ['TMAX', ''] })).toThrow();
  });

  it.each(cases)('%s accepts real identifiers unmodified', (_label, def, field) => {
    const values = field === 'stationId' ? ['GHCND:USW00024233', 'COOP:454769'] : ['TMAX', 'TMIN'];
    const parsed = def.input.parse({
      ...requiredInput(def),
      [field]: values,
    }) as Record<string, unknown>;
    expect(parsed[field]).toEqual(values);
  });
});

describe('noaa_climate_fetch_data — startDate > endDate is a handler-level contract failure', () => {
  it('throws validation_error and never calls the service', async () => {
    const ctx = createMockContext({ errors: noaaClimateFetchData.errors });
    const input = noaaClimateFetchData.input.parse({
      datasetId: 'GHCND',
      startDate: '2024-07-10',
      endDate: '2024-07-01',
    });

    await expect(noaaClimateFetchData.handler(input, ctx)).rejects.toMatchObject({
      data: { reason: 'validation_error' },
    });
    expect(vi.mocked(getCdoService)().fetchData).not.toHaveBeenCalled();
  });

  it('carries an actionable recovery hint naming the ordering rule', async () => {
    const ctx = createMockContext({ errors: noaaClimateFetchData.errors });
    const input = noaaClimateFetchData.input.parse({
      datasetId: 'GHCND',
      startDate: '2024-07-10',
      endDate: '2024-07-01',
    });

    await expect(noaaClimateFetchData.handler(input, ctx)).rejects.toMatchObject({
      data: { recovery: { hint: expect.stringContaining('endDate') } },
    });
  });

  it('allows startDate === endDate (single-day query)', async () => {
    const ctx = createMockContext({ errors: noaaClimateFetchData.errors });
    const input = noaaClimateFetchData.input.parse({
      datasetId: 'GHCND',
      startDate: '2024-07-01',
      endDate: '2024-07-01',
    });

    await expect(noaaClimateFetchData.handler(input, ctx)).resolves.toBeDefined();
  });

  it('compares dates by instant, not lexically — a datetime start against a bare-date end of the same day is not inverted', async () => {
    const ctx = createMockContext({ errors: noaaClimateFetchData.errors });
    const input = noaaClimateFetchData.input.parse({
      datasetId: 'GHCND',
      startDate: '2024-07-01T00:00:00',
      endDate: '2024-07-01',
    });

    await expect(noaaClimateFetchData.handler(input, ctx)).resolves.toBeDefined();
  });

  it('measures the range limit consistently across bare-date and datetime forms', async () => {
    const ctx = createMockContext({ errors: noaaClimateFetchData.errors });
    const input = noaaClimateFetchData.input.parse({
      datasetId: 'GHCND',
      startDate: '2024-01-01T00:00:00',
      endDate: '2024-12-30',
    });

    await expect(noaaClimateFetchData.handler(input, ctx)).resolves.toBeDefined();
  });
});

describe('noaa_climate_fetch_data — guards still fire for the compact and unpadded date forms', () => {
  /** Same instant expressed four ways; every guard must read them identically. */
  const INVERTED_RANGES = [
    ['dashed', '2024-07-10', '2024-07-01'],
    ['compact', '20240710', '20240701'],
    ['unpadded', '2024-7-10', '2024-7-1'],
    ['mixed', '20240710', '2024-7-1'],
    ['sub-ms', '2024-12-31T12:00:00.0002', '2024-12-31T12:00:00.0001'],
    ['sub-ms vs omitted fraction', '2024-12-31T12:00:00.0001', '2024-12-31T12:00:00'],
    ['sub-ms vs bare date', '2024-12-31T00:00:00.0001', '2024-12-31'],
    ['sub-ms vs compact date', '2024-12-31T00:00:00.0001', '20241231'],
    ['9-digit sub-ms', '2024-12-31T12:00:00.000000002', '2024-12-31T12:00:00.000000001'],
    ['10-digit sub-ms', '2024-12-31T12:00:00.1234567891', '2024-12-31T12:00:00.1234567890'],
  ] as const;

  it.each(INVERTED_RANGES)(
    'rejects a %s startDate after endDate',
    async (_form, startDate, endDate) => {
      const ctx = createMockContext({ errors: noaaClimateFetchData.errors });
      const input = noaaClimateFetchData.input.parse({ datasetId: 'GHCND', startDate, endDate });

      await expect(noaaClimateFetchData.handler(input, ctx)).rejects.toMatchObject({
        data: { reason: 'validation_error' },
      });
      expect(vi.mocked(getCdoService)().fetchData).not.toHaveBeenCalled();
    },
  );

  /** 731 days on GHCND — twice the 365-day daily-dataset cap. */
  const OVERLONG_RANGES = [
    ['dashed', '2020-01-01', '2021-12-31'],
    ['compact', '20200101', '20211231'],
    ['unpadded', '2020-1-1', '2021-12-31'],
    ['mixed', '20200101', '2021-12-31'],
  ] as const;

  it.each(OVERLONG_RANGES)(
    'rejects a %s range that exceeds the dataset limit',
    async (_form, startDate, endDate) => {
      const ctx = createMockContext({ errors: noaaClimateFetchData.errors });
      const input = noaaClimateFetchData.input.parse({ datasetId: 'GHCND', startDate, endDate });

      await expect(noaaClimateFetchData.handler(input, ctx)).rejects.toMatchObject({
        data: { reason: 'date_range_exceeded', requestedDays: 731 },
      });
      expect(vi.mocked(getCdoService)().fetchData).not.toHaveBeenCalled();
    },
  );

  const IN_RANGE = [
    ['dashed', '2024-01-01', '2024-07-01'],
    ['compact', '20240101', '20240701'],
    ['unpadded', '2024-1-1', '2024-7-1'],
    ['mixed', '20240101', '2024-7-1'],
    ['sub-ms equal', '2024-12-31T12:00:00.0001', '2024-12-31T12:00:00.0001'],
    ['sub-ms trailing-zero equal', '2024-12-31T12:00:00.1000', '2024-12-31T12:00:00.1'],
    ['zero-fraction vs compact', '2024-7-1T00:00:00.0000', '20240701'],
    ['sub-ms ascending', '2024-12-31T12:00:00.0001', '2024-12-31T12:00:00.0002'],
    ['9-digit ascending', '2024-12-31T12:00:00.000000001', '2024-12-31T12:00:00.000000002'],
  ] as const;

  it.each(IN_RANGE)('admits a %s range inside the limit', async (_form, startDate, endDate) => {
    const ctx = createMockContext({ errors: noaaClimateFetchData.errors });
    const input = noaaClimateFetchData.input.parse({ datasetId: 'GHCND', startDate, endDate });

    await expect(noaaClimateFetchData.handler(input, ctx)).resolves.toBeDefined();
  });

  // `/data` is the one CDO endpoint that rejects the compact and unpadded forms
  // it advertises elsewhere, so the canonical form is what goes on the wire.
  it.each(['20240701', '2024-7-1'])('sends %s to CDO in the canonical form', async (startDate) => {
    const ctx = createMockContext({ errors: noaaClimateFetchData.errors });
    const input = noaaClimateFetchData.input.parse({
      datasetId: 'GHCND',
      startDate,
      endDate: '2024-07-07',
    });

    await noaaClimateFetchData.handler(input, ctx);

    const fetchData = vi.mocked(getCdoService)().fetchData as ReturnType<typeof vi.fn>;
    expect(fetchData.mock.calls[0]![0]).toMatchObject({ startdate: '2024-07-01' });
  });
});

describe('noaa_climate_get_normals — GHCN-Daily station and datatype inputs', () => {
  it.each(['COOP:454769', 'NEXRAD:KATX', 'KATX'])(
    'rejects stationId %j with actionable examples on both surfaces, before any request',
    async (stationId) => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      try {
        const result = await runToolContract(noaaClimateGetNormals, {
          stationId,
          granularity: 'monthly',
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({ error: { code: -32602 } });
        for (const example of ['USW00024233', 'GHCND:USW00024233', 'noaa_climate_find_stations']) {
          expect(JSON.stringify(result.structuredContent)).toContain(example);
          expect(JSON.stringify(result.content)).toContain(example);
        }
        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it.each(['', '   '])('rejects stationId %j', (stationId) => {
    expect(
      noaaClimateGetNormals.input.safeParse({ stationId, granularity: 'monthly' }).success,
    ).toBe(false);
  });

  it.each([[[]], [['']], [['MLY-TAVG-NORMAL', '   ']]])('rejects datatypeId %j', (datatypeId) => {
    expect(
      noaaClimateGetNormals.input.safeParse({
        stationId: 'USW00024233',
        granularity: 'monthly',
        datatypeId,
      }).success,
    ).toBe(false);
  });
});

describe('#65 blank_as_absent — form-client empty strings across all 15 tools', () => {
  /** Run a tool with untyped wire-level arguments (form-client blanks, coerced scalars). */
  function runRaw(
    def: Parameters<typeof runToolContract>[0],
    input: Record<string, unknown>,
    options?: Parameters<typeof runToolContract>[2],
  ) {
    return runToolContract(def, input, options);
  }

  const READ_ONLY_TOOLS = [
    noaaClimateListDatasets,
    noaaClimateListDataCategories,
    noaaClimateListDataTypes,
    noaaClimateListLocationCategories,
    noaaClimateFindLocations,
    noaaClimateFindStations,
    noaaClimateGetStation,
    noaaClimateFetchData,
    noaaClimateGetDailySummaries,
    noaaClimateDataframeDescribe,
    noaaClimateDataframeQuery,
    noaaClimateGetNormals,
    noaaClimateSearchStormEvents,
    noaaClimateGetBillionDollarDisasters,
  ] as const;

  const FETCH_BASE = { datasetId: 'GHCND', startDate: '2024-07-01', endDate: '2024-07-02' };
  const DAILY_BASE = {
    stationId: 'USW00024233',
    startDate: '2024-01-01',
    endDate: '2024-01-02',
    datatypeId: ['TMAX'],
  };
  const NORMALS_BASE = { stationId: 'USW00024233', granularity: 'monthly' as const };
  const VALID_CANVAS_ID = 'AbCdEf0123';

  it('marks all 14 read-only tools readOnlyHint=true and dataframe_drop readOnlyHint=false', () => {
    expect(READ_ONLY_TOOLS).toHaveLength(14);
    for (const def of READ_ONLY_TOOLS) {
      expect(def.annotations?.readOnlyHint, def.name).toBe(true);
    }
    expect(noaaClimateDataframeDrop.annotations?.readOnlyHint).toBe(false);
  });

  type CdoMethod =
    | 'listDatasets'
    | 'listDataCategories'
    | 'listDataTypes'
    | 'listLocationCategories'
    | 'findLocations'
    | 'findStations'
    | 'fetchData';

  interface CdoBlankSpec {
    base: Record<string, unknown>;
    def: (typeof READ_ONLY_TOOLS)[number];
    fields: readonly (readonly [field: string, wireKey: string | undefined])[];
    method: CdoMethod;
    tool: string;
  }

  const CDO_BLANK_SPECS: readonly CdoBlankSpec[] = [
    {
      tool: 'list_datasets',
      def: noaaClimateListDatasets,
      method: 'listDatasets',
      base: {},
      fields: [
        ['datatypeId', 'datatypeid'],
        ['locationId', 'locationid'],
        ['stationId', 'stationid'],
        ['startDate', undefined],
        ['endDate', undefined],
        ['sortField', 'sortfield'],
        ['sortOrder', 'sortorder'],
      ],
    },
    {
      tool: 'list_data_categories',
      def: noaaClimateListDataCategories,
      method: 'listDataCategories',
      base: {},
      fields: [
        ['datasetId', 'datasetid'],
        ['locationId', 'locationid'],
        ['stationId', 'stationid'],
        ['startDate', 'startdate'],
        ['endDate', 'enddate'],
        ['sortField', 'sortfield'],
        ['sortOrder', 'sortorder'],
      ],
    },
    {
      tool: 'list_data_types',
      def: noaaClimateListDataTypes,
      method: 'listDataTypes',
      base: {},
      fields: [
        ['datasetId', 'datasetid'],
        ['datacategoryId', 'datacategoryid'],
        ['locationId', 'locationid'],
        ['stationId', 'stationid'],
        ['startDate', 'startdate'],
        ['endDate', 'enddate'],
        ['sortField', 'sortfield'],
        ['sortOrder', 'sortorder'],
      ],
    },
    {
      tool: 'list_location_categories',
      def: noaaClimateListLocationCategories,
      method: 'listLocationCategories',
      base: {},
      fields: [
        ['sortField', 'sortfield'],
        ['sortOrder', 'sortorder'],
      ],
    },
    {
      tool: 'find_locations',
      def: noaaClimateFindLocations,
      method: 'findLocations',
      base: {},
      fields: [
        ['locationCategoryId', 'locationcategoryid'],
        ['nameContains', undefined],
        ['datasetId', 'datasetid'],
        ['datacategoryId', 'datacategoryid'],
        ['startDate', 'startdate'],
        ['endDate', 'enddate'],
        ['sortField', 'sortfield'],
        ['sortOrder', 'sortorder'],
      ],
    },
    {
      tool: 'find_stations',
      def: noaaClimateFindStations,
      method: 'findStations',
      base: {},
      fields: [
        ['locationId', 'locationid'],
        ['extent', 'extent'],
        ['datasetId', 'datasetid'],
        ['datatypeId', 'datatypeid'],
        ['datacategoryId', 'datacategoryid'],
        ['startDate', 'startdate'],
        ['endDate', 'enddate'],
        ['sortField', 'sortfield'],
        ['sortOrder', 'sortorder'],
      ],
    },
    {
      tool: 'fetch_data',
      def: noaaClimateFetchData,
      method: 'fetchData',
      base: FETCH_BASE,
      fields: [
        ['stationId', 'stationid'],
        ['locationId', 'locationid'],
        ['datatypeId', 'datatypeid'],
        ['units', 'units'],
        ['sortField', 'sortfield'],
        ['sortOrder', 'sortorder'],
      ],
    },
  ];

  const CDO_BLANK_CASES = CDO_BLANK_SPECS.flatMap((spec) =>
    spec.fields.map(
      ([field, wireKey]) =>
        [`${spec.tool}.${field}`, spec.def, spec.method, spec.base, field, wireKey] as const,
    ),
  );

  it.each(CDO_BLANK_CASES)(
    '%s accepts "" as unset via runToolContract, rejects under raw schema and blankAsUnset=false, and rejects "   "',
    async (_label, def, method, base, field, wireKey) => {
      // Raw schema still rejects "" (no per-field blankAsUnset wrapper in src/).
      expect(def.input.safeParse({ ...base, [field]: '' }).success).toBe(false);

      // Disabling blankAsUnset reproduces the pre-0.13.29 -32602 failure.
      const disabled = await contractFailure(
        def,
        { ...base, [field]: '' },
        { input: { blankAsUnset: false } },
      );
      expect(disabled.code).toBe(JsonRpcErrorCode.InvalidParams);

      // Default runToolContract repairs "" to unset.
      const spy = vi.fn().mockResolvedValue({
        results: [],
        metadata: { resultset: { count: 0, limit: 25, offset: 0 } },
      });
      vi.mocked(getCdoService).mockReturnValue({
        [method]: spy,
      } as unknown as ReturnType<typeof getCdoService>);

      const ok = await runRaw(def, { ...base, [field]: '' });
      expect(ok.isError, allText(ok.content)).not.toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
      const sent = spy.mock.calls[0]?.[0] as Record<string, unknown>;
      if (wireKey) expect(sent[wireKey]).toBeUndefined();
      // For list_datasets startDate/endDate, unset keeps default page limit 25 (not 1000 catalog walk).
      if (def === noaaClimateListDatasets && (field === 'startDate' || field === 'endDate')) {
        expect(sent.limit).toBe(25);
      }
      // For find_locations.nameContains, unset avoids name_filter_requires_category and omits appliedNameFilter.
      if (field === 'nameContains') {
        expect(ok.structuredContent).not.toHaveProperty('appliedNameFilter');
      }
      expect(allText(ok.content)).toContain('No records on this page.');

      // Whitespace-only "   " is still rejected before calling the service.
      spy.mockClear();
      const ws = await contractFailure(def, { ...base, [field]: '   ' });
      expect(ws.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it('noaa_climate_get_daily_summaries.units accepts "" as native (unset) and rejects "   "', async () => {
    expect(noaaClimateGetDailySummaries.input.safeParse({ ...DAILY_BASE, units: '' }).success).toBe(
      false,
    );
    const disabled = await contractFailure(
      noaaClimateGetDailySummaries,
      { ...DAILY_BASE, units: '' },
      { input: { blankAsUnset: false } },
    );
    expect(disabled.code).toBe(JsonRpcErrorCode.InvalidParams);

    const fetchMock = vi.fn(async (_url: string | URL | Request) => Response.json([]));
    vi.stubGlobal('fetch', fetchMock);
    const ok = await runRaw(noaaClimateGetDailySummaries, { ...DAILY_BASE, units: '' });
    expect(ok.isError, allText(ok.content)).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.has('units')).toBe(false);
    expect(ok.structuredContent).toMatchObject({ units: 'native' });
    expect(allText(ok.content)).toContain('"units":"native"');

    fetchMock.mockClear();
    const ws = await contractFailure(noaaClimateGetDailySummaries, { ...DAILY_BASE, units: '   ' });
    expect(ws.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('noaa_climate_get_normals.datatypeId accepts "" as unset (granularity defaults) and rejects "   "', async () => {
    expect(noaaClimateGetNormals.input.safeParse({ ...NORMALS_BASE, datatypeId: '' }).success).toBe(
      false,
    );
    const disabled = await contractFailure(
      noaaClimateGetNormals,
      { ...NORMALS_BASE, datatypeId: '' },
      { input: { blankAsUnset: false } },
    );
    expect(disabled.code).toBe(JsonRpcErrorCode.InvalidParams);

    const fetchMock = vi.fn(async (_url: string | URL | Request) => Response.json([]));
    vi.stubGlobal('fetch', fetchMock);
    const ok = await runRaw(noaaClimateGetNormals, { ...NORMALS_BASE, datatypeId: '' });
    expect(ok.isError, allText(ok.content)).not.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.get('dataTypes')).toBe(
      'MLY-TAVG-NORMAL,MLY-TMAX-NORMAL,MLY-TMIN-NORMAL,MLY-PRCP-NORMAL,MLY-SNOW-NORMAL',
    );
    expect(allText(ok.content)).toContain('USW00024233');

    fetchMock.mockClear();
    const ws = await contractFailure(noaaClimateGetNormals, { ...NORMALS_BASE, datatypeId: '   ' });
    expect(ws.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['state', 'countyFips', 'eventType', 'startDate', 'endDate'] as const)(
    'noaa_climate_search_storm_events.%s accepts "" as unset and rejects "   "',
    async (field) => {
      expect(
        noaaClimateSearchStormEvents.input.safeParse({ year: 2024, [field]: '' }).success,
      ).toBe(false);
      const disabled = await contractFailure(
        noaaClimateSearchStormEvents,
        { year: 2024, [field]: '' },
        { input: { blankAsUnset: false } },
      );
      expect(disabled.code).toBe(JsonRpcErrorCode.InvalidParams);

      const ok = await runRaw(noaaClimateSearchStormEvents, { year: 2024, [field]: '' });
      expect(ok.isError, allText(ok.content)).not.toBe(true);
      const searchSpy = vi.mocked(getStormEventsService().search);
      expect(searchSpy).toHaveBeenCalledWith(
        { year: 2024, limit: 10, offset: 0 },
        expect.anything(),
      );
      expect(allText(ok.content)).toContain('**Year:** 2024');

      searchSpy.mockClear();
      const ws = await contractFailure(noaaClimateSearchStormEvents, {
        year: 2024,
        [field]: '   ',
      });
      expect(ws.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(searchSpy).not.toHaveBeenCalled();
    },
  );

  it('preserves noaa_climate_search_storm_events.episodeId pre-existing ^\\s*(?:\\d+\\s*)?$ exception for "" and "   "', async () => {
    expect(z.toJSONSchema(noaaClimateSearchStormEvents.input).properties?.episodeId).toMatchObject({
      pattern: '^\\s*(?:\\d+\\s*)?$',
    });
    for (const episodeId of ['', '   ']) {
      expect(noaaClimateSearchStormEvents.input.safeParse({ year: 2024, episodeId }).success).toBe(
        true,
      );
      const ok = await runRaw(noaaClimateSearchStormEvents, { year: 2024, episodeId });
      expect(ok.isError, allText(ok.content)).not.toBe(true);
      expect(vi.mocked(getStormEventsService().search)).toHaveBeenCalledWith(
        { year: 2024, limit: 10, offset: 0 },
        expect.anything(),
      );
    }
  });

  it.each(['disasterType', 'state'] as const)(
    'noaa_climate_get_billion_dollar_disasters.%s accepts "" as unset and rejects "   "',
    async (field) => {
      expect(noaaClimateGetBillionDollarDisasters.input.safeParse({ [field]: '' }).success).toBe(
        false,
      );
      const disabled = await contractFailure(
        noaaClimateGetBillionDollarDisasters,
        { [field]: '' },
        { input: { blankAsUnset: false } },
      );
      expect(disabled.code).toBe(JsonRpcErrorCode.InvalidParams);

      const ok = await runRaw(noaaClimateGetBillionDollarDisasters, { [field]: '' });
      expect(ok.isError, allText(ok.content)).not.toBe(true);
      const searchEventsSpy = vi.mocked(getBillionDollarDisastersService().searchEvents);
      expect(searchEventsSpy).toHaveBeenCalledWith({ limit: 50, offset: 0 }, expect.anything());
      expect(ok.structuredContent).toMatchObject({ scope: 'US' });
      expect(allText(ok.content)).toContain('**Scope:** US');

      searchEventsSpy.mockClear();
      const ws = await contractFailure(noaaClimateGetBillionDollarDisasters, { [field]: '   ' });
      expect(ws.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(searchEventsSpy).not.toHaveBeenCalled();
    },
  );

  it('also accepts "" as unset/default on optional numeric and boolean fields and rejects "   "', async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request) => Response.json([]));
    vi.stubGlobal('fetch', fetchMock);

    const normalsOk = await runRaw(noaaClimateGetNormals, {
      ...NORMALS_BASE,
      month: '',
      limit: '',
      offset: '',
    });
    expect(normalsOk.isError, allText(normalsOk.content)).not.toBe(true);
    expect(
      (await contractFailure(noaaClimateGetNormals, { ...NORMALS_BASE, month: '   ' })).code,
    ).toBe(JsonRpcErrorCode.InvalidParams);

    const stormOk = await runRaw(noaaClimateSearchStormEvents, {
      year: 2024,
      month: '',
      minTorFScale: '',
      minDamageInUsd: '',
      limit: '',
      offset: '',
    });
    expect(stormOk.isError, allText(stormOk.content)).not.toBe(true);
    expect(vi.mocked(getStormEventsService().search)).toHaveBeenCalledWith(
      { year: 2024, limit: 10, offset: 0 },
      expect.anything(),
    );

    const disastersOk = await runRaw(noaaClimateGetBillionDollarDisasters, {
      startYear: '',
      endYear: '',
      minCostInUsd: '',
      summary: '',
      limit: '',
      offset: '',
    });
    expect(disastersOk.isError, allText(disastersOk.content)).not.toBe(true);
    expect(disastersOk.structuredContent).toMatchObject({ mode: 'events', scope: 'US' });

    const fetchOk = await runRaw(noaaClimateFetchData, {
      ...FETCH_BASE,
      includemetadata: '',
      limit: '',
      offset: '',
    });
    expect(fetchOk.isError, allText(fetchOk.content)).not.toBe(true);
    expect(fetchOk.structuredContent).toMatchObject({
      metadata: { resultset: { limit: 25, offset: 0 } },
    });
  });

  const REQUIRED_BLANK_CASES = [
    ['get_station.stationId', noaaClimateGetStation, { stationId: '' }],
    ['fetch_data.datasetId', noaaClimateFetchData, { ...FETCH_BASE, datasetId: '' }],
    ['fetch_data.startDate', noaaClimateFetchData, { ...FETCH_BASE, startDate: '' }],
    ['fetch_data.endDate', noaaClimateFetchData, { ...FETCH_BASE, endDate: '' }],
    [
      'get_daily_summaries.stationId',
      noaaClimateGetDailySummaries,
      { ...DAILY_BASE, stationId: '' },
    ],
    [
      'get_daily_summaries.startDate',
      noaaClimateGetDailySummaries,
      { ...DAILY_BASE, startDate: '' },
    ],
    ['get_daily_summaries.endDate', noaaClimateGetDailySummaries, { ...DAILY_BASE, endDate: '' }],
    [
      'get_daily_summaries.datatypeId',
      noaaClimateGetDailySummaries,
      { ...DAILY_BASE, datatypeId: '' },
    ],
    ['get_normals.stationId', noaaClimateGetNormals, { ...NORMALS_BASE, stationId: '' }],
    ['get_normals.granularity', noaaClimateGetNormals, { ...NORMALS_BASE, granularity: '' }],
    ['search_storm_events.year', noaaClimateSearchStormEvents, { year: '' }],
    ['dataframe_describe.canvas_id', noaaClimateDataframeDescribe, { canvas_id: '' }],
    ['dataframe_query.canvas_id', noaaClimateDataframeQuery, { canvas_id: '', sql: 'SELECT 1' }],
    ['dataframe_query.sql', noaaClimateDataframeQuery, { canvas_id: VALID_CANVAS_ID, sql: '' }],
  ] as const;

  it.each(REQUIRED_BLANK_CASES)(
    'required field %s still rejects "" through runToolContract',
    async (_label, def, args) => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const failure = await contractFailure(def, args);
      expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('noaa_climate_dataframe_drop (readOnlyHint=false, NOAA_ENABLE_DATAFRAME_DROP=true) still rejects canvas_id=""', async () => {
    vi.resetModules();
    vi.stubEnv('NOAA_ENABLE_DATAFRAME_DROP', 'true');
    const { noaaClimateDataframeDrop: enabledDrop } = await import(
      '@/mcp-server/tools/definitions/noaa-climate-dataframe-drop.tool.js'
    );
    expect(enabledDrop.annotations?.readOnlyHint).toBe(false);
    expect(enabledDrop.annotations?.destructiveHint).toBe(true);
    expect('__mcpDisabled' in enabledDrop).toBe(false);

    const failure = await contractFailure(enabledDrop, { canvas_id: '' });
    expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(failure.text).toContain('canvas_id');
  });

  const ARRAY_MEMBER_CASES = [
    ['list_datasets.datatypeId', noaaClimateListDatasets, {}, 'datatypeId', 'TMAX'],
    ['find_stations.datatypeId', noaaClimateFindStations, {}, 'datatypeId', 'TMAX'],
    ['fetch_data.stationId', noaaClimateFetchData, FETCH_BASE, 'stationId', 'GHCND:USW00024233'],
    ['fetch_data.locationId', noaaClimateFetchData, FETCH_BASE, 'locationId', 'FIPS:37'],
    ['fetch_data.datatypeId', noaaClimateFetchData, FETCH_BASE, 'datatypeId', 'TMAX'],
    [
      'get_normals.datatypeId',
      noaaClimateGetNormals,
      NORMALS_BASE,
      'datatypeId',
      'MLY-TAVG-NORMAL',
    ],
    [
      'get_daily_summaries.datatypeId',
      noaaClimateGetDailySummaries,
      DAILY_BASE,
      'datatypeId',
      'TMAX',
    ],
  ] as const;

  it.each(ARRAY_MEMBER_CASES)(
    'array field %s rejects [""], ["   "], [valid, ""], and [] through runToolContract',
    async (_label, def, base, field, validItem) => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      for (const badArray of [[''], ['   '], [validItem, ''], []]) {
        const failure = await contractFailure(def, { ...base, [field]: badArray });
        expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      'list_datasets.startDate',
      noaaClimateListDatasets,
      { startDate: '2024-02-30' },
      'Date is not a real calendar date.',
    ],
    [
      'find_stations.extent',
      noaaClimateFindStations,
      { extent: '1,2,3' },
      'Extent must be minLat,minLon,maxLat,maxLon',
    ],
    [
      'fetch_data.stationId',
      noaaClimateFetchData,
      { ...FETCH_BASE, stationId: ['KATX'] },
      'GHCND:USW00024233',
    ],
    ['list_datasets.sortField', noaaClimateListDatasets, { sortField: 'bogus' }, 'expected one of'],
    [
      'fetch_data.units',
      noaaClimateFetchData,
      { ...FETCH_BASE, units: 'kelvin' },
      'expected one of',
    ],
    [
      'get_daily_summaries.units',
      noaaClimateGetDailySummaries,
      { ...DAILY_BASE, units: 'native' },
      'expected one of',
    ],
    [
      'search_storm_events.countyFips',
      noaaClimateSearchStormEvents,
      { year: 2024, countyFips: '1001' },
      'five digits',
    ],
    [
      'search_storm_events.episodeId',
      noaaClimateSearchStormEvents,
      { year: 2024, episodeId: 'abc' },
      'Episode ID must contain only digits',
    ],
    [
      'get_billion_dollar_disasters.state',
      noaaClimateGetBillionDollarDisasters,
      { state: 'California' },
      'two-letter US postal code',
    ],
    [
      'get_billion_dollar_disasters.disasterType',
      noaaClimateGetBillionDollarDisasters,
      { disasterType: 'Earthquake' },
      'expected one of',
    ],
  ] as const)(
    'nonblank invalid %s preserves its field-level validation message on both surfaces',
    async (_label, def, args, expectedMessage) => {
      const failure = await contractFailure(def, args);
      expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(failure.message).toContain(expectedMessage);
      expect(failure.text).toContain(expectedMessage);
    },
  );

  it('keeps tools/list input schemas free of empty-string wrapper unions across optional fields', () => {
    const findLocProps = z.toJSONSchema(noaaClimateFindLocations.input, { io: 'input' })
      .properties as Record<string, Record<string, unknown>>;
    expect(findLocProps.locationCategoryId).toMatchObject({ type: 'string', minLength: 1 });
    expect(findLocProps.nameContains).toMatchObject({ type: 'string', minLength: 1 });

    const dailyProps = z.toJSONSchema(noaaClimateGetDailySummaries.input, { io: 'input' })
      .properties as Record<string, Record<string, unknown>>;
    expect(dailyProps.units).toMatchObject({ type: 'string', enum: ['metric', 'standard'] });

    const disastersProps = z.toJSONSchema(noaaClimateGetBillionDollarDisasters.input, {
      io: 'input',
    }).properties as Record<string, Record<string, unknown>>;
    expect(disastersProps.state).toMatchObject({
      type: 'string',
      pattern: '^\\s*[A-Za-z]{2}\\s*$',
    });

    const stormProps = z.toJSONSchema(noaaClimateSearchStormEvents.input, { io: 'input' })
      .properties as Record<string, Record<string, unknown>>;
    expect(stormProps.countyFips).toMatchObject({
      type: 'string',
      pattern: '^\\s*(?:FIPS:)?\\d{5}\\s*$',
    });
    expect(stormProps.state).toMatchObject({ type: 'string', minLength: 1 });

    const fetchProps = z.toJSONSchema(noaaClimateFetchData.input, { io: 'input' })
      .properties as Record<string, Record<string, unknown>>;
    expect(fetchProps.stationId).toMatchObject({ type: 'array', minItems: 1 });
    expect(fetchProps.units).toMatchObject({ type: 'string', enum: ['standard', 'metric'] });
  });
});
