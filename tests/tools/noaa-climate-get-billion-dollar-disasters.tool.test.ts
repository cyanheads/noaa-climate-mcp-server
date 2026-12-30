/**
 * @fileoverview Tests for the noaa_climate_get_billion_dollar_disasters tool —
 * both consumption surfaces, the declared error contract, and the boundaries
 * (empty result, cap reached, offset past the end, rejected input).
 * @module tests/tools/noaa-climate-get-billion-dollar-disasters.tool.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noaaClimateGetBillionDollarDisasters as billionDollarDisasters } from '@/mcp-server/tools/definitions/noaa-climate-get-billion-dollar-disasters.tool.js';
import { allText, firstText } from '../helpers/content.js';
import { contractFailure } from '../helpers/contract-failure.js';

vi.mock(
  '@/services/billion-dollar-disasters/billion-dollar-disasters-service.js',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('@/services/billion-dollar-disasters/billion-dollar-disasters-service.js')
      >();
    return { ...original, getBillionDollarDisastersService: vi.fn() };
  },
);

import {
  BillionDollarDisastersService,
  getBillionDollarDisastersService,
} from '@/services/billion-dollar-disasters/billion-dollar-disasters-service.js';
import {
  EVENTS_CA_CSV,
  EVENTS_DC_CSV,
  EVENTS_US_CSV,
  TIME_SERIES_CA_CSV,
  TIME_SERIES_US_CSV,
} from '../fixtures/billion-dollar-disasters.js';

const ONE_BILLION = 1_000_000_000;

const NATIONAL_SOURCE = {
  sourceFile: 'events-US.csv',
  declaredCostUnit: 'millions of dollars',
  firstYear: 1980,
  lastYear: 2024,
};

const HELENE = {
  name: 'Hurricane Helene (September 2024)',
  disasterType: 'Tropical Cyclone',
  beginDate: '2024-09-24',
  endDate: '2024-09-29',
  cpiAdjustedCostInUsd: 78_721_000_000,
  unadjustedCostInUsd: 78_721_000_000,
  deaths: 219,
};

const MILTON = {
  name: 'Hurricane Milton (October 2024)',
  disasterType: 'Tropical Cyclone',
  beginDate: '2024-10-09',
  endDate: '2024-10-10',
  cpiAdjustedCostInUsd: 34_250_000_000,
  unadjustedCostInUsd: 34_250_000_000,
  deaths: 32,
};

const NATIONAL_SUMMARY_SOURCE = {
  sourceFile: 'time-series-US.csv',
  declaredCostUnit: 'billions of dollars',
  firstYear: 1980,
  lastYear: 2024,
};

const YEAR_2024 = {
  year: 2024,
  byDisasterType: [
    {
      disasterType: 'Tropical Cyclone',
      eventCount: 5,
      costInUsd: 124 * ONE_BILLION,
      confidenceBoundsInUsd: {
        lower75: 104.2 * ONE_BILLION,
        upper75: 143.5 * ONE_BILLION,
        lower90: 100.1 * ONE_BILLION,
        upper90: 147.9 * ONE_BILLION,
        lower95: 96.9 * ONE_BILLION,
        upper95: 152.4 * ONE_BILLION,
      },
    },
    { disasterType: 'All Disasters', eventCount: 27, costInUsd: 182.7 * ONE_BILLION },
  ],
};

const STATE_YEAR_2022 = {
  year: 2022,
  byDisasterType: [
    {
      disasterType: 'Wildfire',
      eventCount: 1,
      costRangeInUsd: { low: 1_000_000_000, high: 2_000_000_000 },
    },
  ],
};

function mockService(overrides: { searchEvents?: unknown; searchSummaries?: unknown }): void {
  vi.mocked(getBillionDollarDisastersService).mockReturnValue({
    searchEvents: vi.fn().mockResolvedValue({
      ...NATIONAL_SOURCE,
      disasters: [HELENE, MILTON],
      totalCount: 2,
      disasterTypesInFile: ['Drought', 'Flooding', 'Tropical Cyclone'],
    }),
    searchSummaries: vi.fn().mockResolvedValue({
      ...NATIONAL_SUMMARY_SOURCE,
      summaries: [YEAR_2024],
      totalCount: 1,
    }),
    ...overrides,
  } as unknown as ReturnType<typeof getBillionDollarDisastersService>);
}

const parse = (input: Record<string, unknown>) => billionDollarDisasters.input.parse(input);

const run = (input: Record<string, unknown>) => {
  const ctx = createMockContext({ errors: billionDollarDisasters.errors });
  return { ctx, result: billionDollarDisasters.handler(parse(input), ctx) };
};

async function captureFailure(input: Record<string, unknown>): Promise<McpError> {
  try {
    await run(input).result;
  } catch (error) {
    if (error instanceof McpError) return error;
    throw error;
  }
  throw new Error('Expected the handler to throw.');
}

beforeEach(() => {
  mockService({});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('events mode — structuredContent', () => {
  it('returns individual disasters with costs in whole US dollars', async () => {
    const { result } = run({});
    const output = await result;

    expect(output.mode).toBe('events');
    expect(output.scope).toBe('US');
    expect(output.sourceFile).toBe('events-US.csv');
    expect(output.declaredCostUnit).toBe('millions of dollars');
    expect(output.coveredYears).toEqual({ first: 1980, last: 2024 });
    expect(output.summaries).toBeUndefined();
    expect(output.disasters?.[0]).toEqual(HELENE);
    // The 1000x trap: Helene is 78,721 million, never 78,721 billion.
    expect(output.disasters?.[0]?.cpiAdjustedCostInUsd).toBe(78_721_000_000);
    expect(output.disasters?.[0]?.cpiAdjustedCostInUsd).not.toBe(78_721_000_000_000);
  });

  it('reports the match total through enrichment', async () => {
    const { ctx, result } = run({});
    await result;

    expect(getEnrichment(ctx).totalCount).toBe(2);
    expect(getEnrichment(ctx).notice).toContain('retired');
    expect(getEnrichment(ctx).notice).not.toContain('clamped');
  });
});

describe('events mode — rendered content', () => {
  it('renders every disaster field, with the unit stated unambiguously', async () => {
    const { result } = run({});
    const text = firstText(billionDollarDisasters.format!(await result));

    expect(text).toContain('Hurricane Helene (September 2024)');
    expect(text).toContain('Tropical Cyclone');
    expect(text).toContain('2024-09-24 – 2024-09-29');
    expect(text).toContain('$78,721,000,000 USD');
    expect(text).toContain('**Deaths:** 219');
    expect(text).toContain('whole US dollars');
    expect(text).toContain('millions of dollars');
    expect(text).toContain('**Coverage:** 1980–2024');
    expect(text).toContain('events-US.csv');
  });

  it('never renders a per-event cost as though it were billions', async () => {
    const { result } = run({});
    const text = firstText(billionDollarDisasters.format!(await result));

    expect(text).not.toContain('78,721 billion');
    expect(text).not.toContain('$78,721 ');
  });

  it('renders the empty-page marker when nothing is on the page', async () => {
    mockService({
      searchEvents: vi.fn().mockResolvedValue({
        ...NATIONAL_SOURCE,
        disasters: [],
        totalCount: 0,
        disasterTypesInFile: [],
      }),
    });
    const { result } = run({});
    const text = firstText(billionDollarDisasters.format!(await result));

    expect(text).toContain('_No records on this page._');
  });
});

describe('summary mode', () => {
  it('returns per-year tallies instead of disasters', async () => {
    const { result } = run({ summary: true });
    const output = await result;

    expect(output.mode).toBe('summary');
    expect(output.sourceFile).toBe('time-series-US.csv');
    expect(output.declaredCostUnit).toBe('billions of dollars');
    expect(output.disasters).toBeUndefined();
    expect(output.summaries?.[0]?.year).toBe(2024);
    expect(
      output.summaries?.[0]?.byDisasterType.find((t) => t.disasterType === 'All Disasters')
        ?.costInUsd,
    ).toBe(182_700_000_000);
  });

  it('renders counts, costs, and confidence bands', async () => {
    const { result } = run({ summary: true });
    const text = firstText(billionDollarDisasters.format!(await result));

    expect(text).toContain('## 2024');
    expect(text).toContain('**Tropical Cyclone:** 5 events');
    expect(text).toContain('**All Disasters:** 27 events');
    expect(text).toContain('$124,000,000,000 USD');
    expect(text).toContain('$182,700,000,000 USD');
    expect(text).toContain('95% $96,900,000,000–$152,400,000,000');
  });

  it('renders a state scope’s binned range and says it is not a point estimate', async () => {
    mockService({
      searchSummaries: vi.fn().mockResolvedValue({
        sourceFile: 'time-series-CA.csv',
        declaredCostUnit: 'millions of dollars',
        firstYear: 1980,
        lastYear: 2024,
        summaries: [STATE_YEAR_2022],
        totalCount: 1,
      }),
    });
    const { result } = run({ summary: true, state: 'CA' });
    const output = await result;
    const text = firstText(billionDollarDisasters.format!(output));

    expect(output.scope).toBe('CA');
    expect(output.summaries?.[0]?.byDisasterType[0]?.costRangeInUsd).toEqual({
      low: 1_000_000_000,
      high: 2_000_000_000,
    });
    // A single disaster reads as "1 event", never "1 events".
    expect(text).toContain('**Wildfire:** 1 event |');
    expect(text).toContain('$1,000,000,000–$2,000,000,000 USD');
    expect(text).toContain('range, not a point estimate');
  });

  it('renders the empty-page marker in summary mode too', async () => {
    mockService({
      searchSummaries: vi
        .fn()
        .mockResolvedValue({ ...NATIONAL_SUMMARY_SOURCE, summaries: [], totalCount: 0 }),
    });
    const { result } = run({ summary: true });
    const text = firstText(billionDollarDisasters.format!(await result));

    expect(text).toContain('_No records on this page._');
  });
});

describe('scope and filter forwarding', () => {
  it.each(['CA', 'ca', ' ca ', '\uFEFF\u2028ca\u2029'])(
    'preserves accepted state spelling %j until service normalization',
    async (state) => {
      const output = await run({ state, limit: 100, offset: 100 }).result;
      expect(output.scope).toBe('CA');
      expect(getBillionDollarDisastersService().searchEvents).toHaveBeenCalledWith(
        { state, limit: 100, offset: 100 },
        expect.anything(),
      );
    },
  );
  it('upper-cases the state on the response and forwards it to the service', async () => {
    const searchEvents = vi.fn().mockResolvedValue({
      ...NATIONAL_SOURCE,
      sourceFile: 'events-CA.csv',
      disasters: [],
      totalCount: 0,
      disasterTypesInFile: [],
    });
    mockService({ searchEvents });

    const output = await run({ state: 'ca' }).result;

    expect(output.scope).toBe('CA');
    expect(searchEvents.mock.calls[0]?.[0]).toMatchObject({ state: 'ca' });
  });

  it('forwards every filter to the service', async () => {
    const searchEvents = vi.fn().mockResolvedValue({
      ...NATIONAL_SOURCE,
      disasters: [HELENE],
      totalCount: 1,
      disasterTypesInFile: ['Tropical Cyclone'],
    });
    mockService({ searchEvents });

    await run({
      startYear: 2000,
      endYear: 2024,
      disasterType: 'Tropical Cyclone',
      minCostInUsd: ONE_BILLION,
      limit: 10,
      offset: 5,
    }).result;

    expect(searchEvents.mock.calls[0]?.[0]).toEqual({
      startYear: 2000,
      endYear: 2024,
      disasterType: 'Tropical Cyclone',
      minCostInUsd: ONE_BILLION,
      limit: 10,
      offset: 5,
    });
  });

  it('omits filters the caller did not supply rather than sending defaults', async () => {
    const searchEvents = vi.fn().mockResolvedValue({
      ...NATIONAL_SOURCE,
      disasters: [],
      totalCount: 0,
      disasterTypesInFile: [],
    });
    mockService({ searchEvents });

    await run({}).result;

    expect(searchEvents.mock.calls[0]?.[0]).toEqual({ limit: 50, offset: 0 });
  });
});

describe('input validation', () => {
  it('accepts the seven disaster classes exactly as NCEI writes them', () => {
    for (const type of [
      'Drought',
      'Flooding',
      'Freeze',
      'Severe Storm',
      'Tropical Cyclone',
      'Wildfire',
      'Winter Storm',
    ]) {
      expect(parse({ disasterType: type }).disasterType).toBe(type);
    }
  });

  it('rejects a lower-case disaster class instead of coercing it', () => {
    expect(() => parse({ disasterType: 'tropical cyclone' })).toThrow();
  });

  it('rejects a kebab-case disaster class instead of ignoring it', () => {
    expect(() => parse({ disasterType: 'tropical-cyclone' })).toThrow();
  });

  it('rejects a year before the corpus begins', () => {
    expect(() => parse({ startYear: 1979 })).toThrow();
    expect(() => parse({ endYear: 1979 })).toThrow();
  });

  it('rejects a fractional year', () => {
    expect(() => parse({ startYear: 2024.5 })).toThrow();
  });

  it('rejects a blank state code', () => {
    expect(() => parse({ state: '   ' })).toThrow();
  });

  it('rejects a negative cost floor', () => {
    expect(() => parse({ minCostInUsd: -1 })).toThrow();
  });

  it('rejects nonpositive limits and accepts an oversized request for clamping', () => {
    expect(() => parse({ limit: 0 })).toThrow();
    expect(parse({ limit: 101 }).limit).toBe(101);
  });

  it('defaults to the events mode, a 50-record page, and no offset', () => {
    expect(parse({})).toMatchObject({ summary: false, limit: 50, offset: 0 });
  });
});

describe('archive download contract', () => {
  beforeEach(() => {
    vi.mocked(getBillionDollarDisastersService).mockReturnValue(
      new BillionDollarDisastersService(),
    );
  });

  it('distinguishes an empty DC source from a filter miss on both surfaces', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(EVENTS_DC_CSV)),
    );
    const result = await runToolContract(billionDollarDisasters, {
      state: ' dc ',
      startYear: 2026,
      minCostInUsd: 1,
      offset: 200,
      limit: 101,
    });
    expect(result.structuredContent).toMatchObject({
      scope: 'DC',
      sourceFile: 'events-DC.csv',
      declaredCostUnit: 'millions of dollars',
      costBasis: 'national',
      totalCount: 0,
      disasters: [],
      notice: expect.stringContaining('no event rows'),
    });
    for (const key of ['coveredYears', 'truncated', 'exhausted'])
      expect(result.structuredContent).not.toHaveProperty(key);
    const text = result.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('\n');
    for (const phrase of [
      'no event rows',
      'events-DC.csv',
      'millions of dollars',
      'national',
      'retired',
      'clamped',
    ])
      expect(text).toContain(phrase);
    expect(text).not.toMatch(/Coverage:|matched|past the end|minCostInUsd|0–0/);
  });

  describe.each([false, true])('summary=%s', (summary) => {
    it.each([
      [404, undefined],
      [404, ' us '],
      [200, 'DC'],
      [503, undefined],
      ['network', undefined],
      [501, undefined],
    ] as const)('routes %s for %s without caching the failure', async (status, state) => {
      vi.useFakeTimers();
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          if (status === 'network')
            throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
          return new Response('<!DOCTYPE html><html><title>Maintenance</title></html>', { status });
        }),
      );
      const input = { summary, state };
      const pending = contractFailure(billionDollarDisasters, input);
      await vi.advanceTimersByTimeAsync(15_000);
      const failure = await pending;
      expect(failure.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
      expect(failure.data.reason).toBe('service_unavailable');
      expect(failure.data.retryable).toBe(status !== 501);
      const guidance = status === 501 ? 'Do not retry' : 'retry the same';
      expect(failure.data.recovery?.hint).toContain(guidance);
      expect(failure.text).toContain(guidance);
      expect(failure.text).toContain('service_unavailable');
      expect(JSON.stringify(failure)).not.toContain('<html>');
      expect(fetch).toHaveBeenCalledTimes(status === 503 || status === 'network' ? 4 : 1);
      vi.mocked(fetch).mockResolvedValueOnce(new Response('broken csv'));
      const malformed = await contractFailure(billionDollarDisasters, input);
      expect(malformed.data.reason).toBe('malformed_export');
      expect(malformed.text).toContain('malformed_export');
    });

    it('rejects malformed numeric cells as malformed_export without caching the broken export', async () => {
      const broken = summary
        ? TIME_SERIES_US_CSV.replace(',40.7,', ',?,')
        : `${EVENTS_US_CSV.split('\n').slice(0, 3).join('\n')}\nTest,Flooding,19800410,19800417,?,,?\n`;
      const valid = summary ? TIME_SERIES_US_CSV : EVENTS_US_CSV;
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(new Response(broken))
          .mockResolvedValueOnce(new Response(valid)),
      );
      const failure = await contractFailure(billionDollarDisasters, { summary, limit: 1 });
      expect(failure.code).toBe(JsonRpcErrorCode.SerializationError);
      expect(failure.data.reason).toBe('malformed_export');
      expect(failure.data.recovery?.hint).toContain('NCEI export changed shape');
      expect(failure.text).toContain('malformed_export');
      expect(failure.text).toContain('NCEI export changed shape');

      const retry = await runToolContract(billionDollarDisasters, { summary, limit: 1 });
      expect(retry.isError).not.toBe(true);
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it.each([
      [429, JsonRpcErrorCode.RateLimited],
      [504, JsonRpcErrorCode.Timeout],
    ])('keeps HTTP %i separate', async (status, code) => {
      vi.useFakeTimers();
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('', { status })),
      );
      const pending = contractFailure(billionDollarDisasters, { summary });
      await vi.advanceTimersByTimeAsync(15_000);
      const failure = await pending;
      expect(failure.code).toBe(code);
      expect(failure.data.reason).not.toBe('service_unavailable');
      expect(failure.text).not.toContain('service_unavailable');
    });
  });
});

describe('declared error contract', () => {
  it('declares exactly the reasons the handler and service can emit', () => {
    expect(billionDollarDisasters.errors?.map((entry) => entry.reason).sort()).toEqual([
      'invalid_year_range',
      'malformed_export',
      'service_unavailable',
      'unknown_state',
    ]);
  });

  it.each(['California', 'C1', '   '])(
    'explains rejected state %j on both surfaces',
    async (state) => {
      const failure = await contractFailure(billionDollarDisasters, { state });
      expect(failure.data.reason).toBe('invalid_arguments');
      expect(failure.data.issues).toMatchObject([{ pattern: '/^\\s*[A-Za-z]{2}\\s*$/' }]);
      for (const surface of [failure.message, failure.text, failure.data.recovery?.hint]) {
        expect(surface).toContain('two-letter US postal code such as "CA"');
      }

      expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(failure.text).toContain('state');
    },
  );

  it('treats empty state "" as unset (national scope) through the wire contract', async () => {
    const response = await runToolContract(billionDollarDisasters, { state: '' });
    expect(response.isError).not.toBe(true);
    expect(getBillionDollarDisastersService().searchEvents).toHaveBeenCalledWith(
      { limit: 50, offset: 0 },
      expect.anything(),
    );
    expect(response.structuredContent).toMatchObject({
      mode: 'events',
      scope: 'US',
      sourceFile: 'events-US.csv',
    });
    expect(response.structuredContent).not.toHaveProperty('costBasis');
    expect(firstText(response.content)).toContain('**Scope:** US');
  });

  it('rejects a three-letter code before the handler', () => {
    expect(() => parse({ state: 'CAL' })).toThrow();
  });

  it('fails with invalid_year_range when the range is inverted', async () => {
    const failure = await contractFailure(billionDollarDisasters, {
      startYear: 2024,
      endYear: 2000,
    });

    expect(failure.data.reason).toBe('invalid_year_range');
    expect(failure.message).toContain('2024');
    expect(failure.message).toContain('2000');
    expect(failure.data.recovery).toMatchObject({ hint: expect.stringContaining('Swap') });
  });

  it('accepts a range whose ends are equal', async () => {
    await expect(run({ startYear: 2024, endYear: 2024 }).result).resolves.toBeDefined();
  });

  it('lets a service failure through with its reason intact', async () => {
    mockService({
      searchEvents: vi.fn().mockRejectedValue(
        new McpError(JsonRpcErrorCode.SerializationError, 'export changed shape', {
          reason: 'malformed_export',
          sourceFile: 'events-US.csv',
        }),
      ),
    });

    expect((await captureFailure({})).data?.reason).toBe('malformed_export');
  });

  it.each([
    ['unknown_state', JsonRpcErrorCode.NotFound],
    ['malformed_export', JsonRpcErrorCode.SerializationError],
  ] as const)('puts the declared %s hint on the wire for a service throw', async (reason, code) => {
    // The service throws `{ reason }` alone; the hint the caller reads comes
    // from this tool's declared contract.
    mockService({
      searchEvents: vi
        .fn()
        .mockRejectedValue(new McpError(code, `NCEI failure (${reason}).`, { reason })),
    });
    const declared = billionDollarDisasters.errors?.find((entry) => entry.reason === reason);

    const failure = await contractFailure(billionDollarDisasters, {});

    expect(failure.code).toBe(code);
    expect(failure.data.reason).toBe(reason);
    expect(failure.data.recovery?.hint).toBe(declared?.recovery);
  });
});

describe('zero-match notice — a valid class the scope does not carry', () => {
  // disasterType is a z.enum, so a misspelling never reaches the handler. What
  // does reach it is a real NCEI class that this export holds no rows of, and
  // the year range is the wrong thing to widen in response.
  const CA_WITHOUT_TROPICAL_CYCLONE = {
    sourceFile: 'events-CA.csv',
    declaredCostUnit: 'millions of dollars',
    firstYear: 1982,
    lastYear: 2023,
    disasters: [],
    totalCount: 0,
    disasterTypesInFile: ['Drought', 'Flooding', 'Freeze', 'Severe Storm', 'Wildfire'],
  };

  beforeEach(() => {
    mockService({ searchEvents: vi.fn().mockResolvedValue(CA_WITHOUT_TROPICAL_CYCLONE) });
  });

  it('names the classes the export actually holds', async () => {
    const { ctx, result } = run({ state: 'CA', disasterType: 'Tropical Cyclone' });
    await result;

    const notice = getEnrichment(ctx).notice as string;
    expect(notice).toContain('events-CA.csv carries no Tropical Cyclone');
    expect(notice).toContain('Drought, Flooding, Freeze, Severe Storm, Wildfire');
  });

  it('says so ahead of the coverage span, which is not what emptied the page', async () => {
    const { ctx, result } = run({ state: 'CA', disasterType: 'Tropical Cyclone' });
    await result;

    const notice = getEnrichment(ctx).notice as string;
    const classSentence = notice.indexOf('carries no Tropical Cyclone');
    const coverageSentence = notice.indexOf('The export covers');
    expect(classSentence).toBeGreaterThan(-1);
    expect(coverageSentence).toBeGreaterThan(-1);
    expect(classSentence).toBeLessThan(coverageSentence);
  });

  it('reaches the rendered content surface, not just structuredContent', async () => {
    const rendered = await runToolContract(billionDollarDisasters, {
      state: 'CA',
      disasterType: 'Tropical Cyclone',
    });

    const text = rendered.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('\n');
    expect(text).toContain('events-CA.csv carries no Tropical Cyclone');
    expect(text).toContain('Drought, Flooding, Freeze, Severe Storm, Wildfire');
  });

  it('stays quiet when the class is present and a narrowing filter is what missed', async () => {
    mockService({
      searchEvents: vi.fn().mockResolvedValue({
        ...CA_WITHOUT_TROPICAL_CYCLONE,
        disasterTypesInFile: ['Drought', 'Flooding', 'Tropical Cyclone'],
      }),
    });
    const { ctx, result } = run({ state: 'CA', disasterType: 'Tropical Cyclone', startYear: 2026 });
    await result;

    const notice = getEnrichment(ctx).notice as string;
    expect(notice).not.toContain('carries no');
    expect(notice).toContain('past the end');
  });

  it('stays quiet in summary mode, where every class has a column', async () => {
    mockService({
      searchSummaries: vi
        .fn()
        .mockResolvedValue({ ...NATIONAL_SUMMARY_SOURCE, summaries: [], totalCount: 0 }),
    });
    const { ctx, result } = run({ summary: true, disasterType: 'Tropical Cyclone' });
    await result;

    expect(getEnrichment(ctx).notice as string).not.toContain('carries no');
  });
});

describe('cost basis on a state scope', () => {
  // Per-state event rows are national disasters that reached the state and
  // carry the national figure, so summing states double-counts. A caller who
  // pages results only ever sees the response, never the tool description.
  const CA_EVENTS = {
    sourceFile: 'events-CA.csv',
    declaredCostUnit: 'millions of dollars',
    firstYear: 1982,
    lastYear: 2023,
    disasters: [
      {
        name: 'California Firestorm (November 2018)',
        disasterType: 'Wildfire',
        beginDate: '2018-11-08',
        endDate: '2018-11-25',
        cpiAdjustedCostInUsd: 30_000_000_000,
        unadjustedCostInUsd: 24_000_000_000,
        deaths: 106,
      },
    ],
    totalCount: 1,
    disasterTypesInFile: ['Flooding', 'Wildfire'],
  };

  beforeEach(() => {
    mockService({ searchEvents: vi.fn().mockResolvedValue(CA_EVENTS) });
  });

  it('declares the basis in structuredContent', async () => {
    const output = await run({ state: 'CA', startYear: 2018, endYear: 2018 }).result;

    expect(output.scope).toBe('CA');
    expect(output.costBasis).toBe('national');
  });

  it('says in the rendered text that the figure is not a state share', async () => {
    const output = await run({ state: 'CA', startYear: 2018, endYear: 2018 }).result;
    const text = firstText(billionDollarDisasters.format!(output));

    expect(text).toContain('national');
    expect(text).toContain('not a CA share');
    expect(text).toMatch(/summing states double-counts/i);
    // The disclosure has to sit beside the figure it qualifies.
    expect(text).toContain('$30,000,000,000 USD');
  });

  it('omits the basis for the national scope, where the distinction cannot arise', async () => {
    mockService({});
    const output = await run({}).result;
    const text = firstText(billionDollarDisasters.format!(output));

    expect(output.costBasis).toBeUndefined();
    expect(text).not.toContain('not a US share');
  });

  it('omits the basis in summary mode, whose state rows are not national costs', async () => {
    mockService({
      searchSummaries: vi.fn().mockResolvedValue({
        sourceFile: 'time-series-CA.csv',
        declaredCostUnit: 'millions of dollars',
        firstYear: 1980,
        lastYear: 2024,
        summaries: [STATE_YEAR_2022],
        totalCount: 1,
      }),
    });
    const output = await run({ summary: true, state: 'CA' }).result;

    expect(output.costBasis).toBeUndefined();
  });

  it.each(['US', ' us ', 'Us'])(
    'omits costBasis and state-share text for explicit national state %j on both surfaces',
    async (state) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(EVENTS_US_CSV)),
      );
      vi.mocked(getBillionDollarDisastersService).mockReturnValue(
        new BillionDollarDisastersService(),
      );
      const explicit = await runToolContract(billionDollarDisasters, { state, limit: 1 });
      const omitted = await runToolContract(billionDollarDisasters, { limit: 1 });

      expect(explicit.isError).not.toBe(true);
      expect(explicit.structuredContent).toEqual(omitted.structuredContent);
      expect(explicit.structuredContent).toMatchObject({
        scope: 'US',
        sourceFile: 'events-US.csv',
      });
      expect(explicit.structuredContent).not.toHaveProperty('costBasis');

      const explicitText = allText(explicit.content);
      const omittedText = allText(omitted.content);
      expect(explicitText).toBe(omittedText);
      expect(explicitText).not.toContain('not a US share');
      expect(explicitText).not.toContain('**Cost basis:**');
    },
  );

  it('keeps costBasis and state-share text for a real state export through the real service', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(EVENTS_CA_CSV)),
    );
    vi.mocked(getBillionDollarDisastersService).mockReturnValue(
      new BillionDollarDisastersService(),
    );
    const response = await runToolContract(billionDollarDisasters, { state: 'CA', limit: 1 });
    expect(response.structuredContent).toMatchObject({
      scope: 'CA',
      sourceFile: 'events-CA.csv',
      costBasis: 'national',
    });
    const text = allText(response.content);
    expect(text).toContain('**Cost basis:** national');
    expect(text).toContain('not a CA share');
  });

  it.each(['US', ' us '])(
    'preserves raw %j forwarding to the service while resolving scope to US',
    async (state) => {
      const searchEvents = vi.fn().mockResolvedValue({
        ...NATIONAL_SOURCE,
        disasters: [HELENE],
        totalCount: 1,
        disasterTypesInFile: ['Tropical Cyclone'],
      });
      mockService({ searchEvents });
      const output = await run({ state, limit: 1 }).result;

      expect(output.scope).toBe('US');
      expect(output.costBasis).toBeUndefined();
      expect(searchEvents).toHaveBeenCalledWith({ state, limit: 1, offset: 0 }, expect.anything());
    },
  );

  it.each(['US', ' us '])(
    'omits state binned-cost guidance in empty summary mode for explicit national state %j',
    async (state) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(TIME_SERIES_US_CSV)),
      );
      vi.mocked(getBillionDollarDisastersService).mockReturnValue(
        new BillionDollarDisastersService(),
      );
      const explicit = await runToolContract(billionDollarDisasters, {
        state,
        summary: true,
        startYear: 2026,
        minCostInUsd: 1,
      });
      const omitted = await runToolContract(billionDollarDisasters, {
        summary: true,
        startYear: 2026,
        minCostInUsd: 1,
      });

      expect(explicit.isError).not.toBe(true);
      expect(explicit.structuredContent).toEqual(omitted.structuredContent);
      const explicitNotice = (explicit.structuredContent as { notice?: string }).notice ?? '';
      const explicitText = allText(explicit.content);
      for (const surface of [explicitNotice, explicitText]) {
        expect(surface).not.toContain('binned cost ranges');
        expect(surface).not.toContain('top of the bin');
      }
    },
  );

  it.each([
    ['with minCostInUsd', { state: 'CA', summary: true, startYear: 2026, minCostInUsd: 1 }],
    ['without minCostInUsd', { state: 'CA', summary: true, startYear: 2026 }],
  ])(
    'keeps state binned-cost guidance in empty summary mode for CA (%s) on both surfaces',
    async (_label, input) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(TIME_SERIES_CA_CSV)),
      );
      vi.mocked(getBillionDollarDisastersService).mockReturnValue(
        new BillionDollarDisastersService(),
      );
      const response = await runToolContract(billionDollarDisasters, input);

      expect(response.isError).not.toBe(true);
      const notice = (response.structuredContent as { notice?: string }).notice ?? '';
      const text = allText(response.content);
      for (const surface of [notice, text]) {
        expect(surface).toContain('binned cost ranges');
        expect(surface).toContain('top of the bin');
      }
    },
  );
});

describe('definition language', () => {
  /** Walk the serialized output schema, which carries every nested `.describe()`. */
  type JsonSchemaNode = {
    description?: string;
    properties?: Record<string, JsonSchemaNode>;
    items?: JsonSchemaNode;
  };
  const outputSchema = z.toJSONSchema(billionDollarDisasters.output) as JsonSchemaNode;
  const field = (...path: string[]): string => {
    let node: JsonSchemaNode | undefined = outputSchema;
    for (const key of path) {
      node = key === '[]' ? node?.items : node?.properties?.[key];
    }
    if (node?.description === undefined) {
      throw new Error(`No description at ${path.join('.')}`);
    }
    return node.description;
  };

  it('does not promise seven byDisasterType entries a disasterType filter cannot deliver', () => {
    // With disasterType set the service returns exactly one entry, which the
    // input describe already says — the two must not contradict each other.
    const description = field('summaries', '[]', 'byDisasterType');

    expect(description).toContain('disasterType');
    expect(description).not.toMatch(
      /^The seven disaster classes plus the "All Disasters" total\.$/,
    );
  });

  it('states what declaredCostUnit is without coaching the reader on using it', () => {
    const description = field('declaredCostUnit');

    expect(description).not.toContain('can be checked');
    expect(description).not.toContain('applied again');
    expect(description).toContain('whole US dollars');
  });

  it('states the response shape without coaching the reader on when to ask for it', () => {
    expect(billionDollarDisasters.description).not.toContain('shape for trend questions');
  });

  it('keeps the caveats that stop a wrong reading while staying under 1,500 characters', () => {
    const description = billionDollarDisasters.description ?? '';

    expect(description).toContain('WHOLE US DOLLARS');
    expect(description).toContain('declaredCostUnit');
    expect(description).toContain('NATIONAL cost');
    expect(description).toContain('double-counts');
    expect(description.length).toBeLessThan(1_500);
  });
});

describe('boundaries', () => {
  it('restores the bulk ceiling on both surfaces with clamping disabled', async () => {
    vi.resetModules();
    vi.stubEnv('NOAA_CLAMP_LIMITS', 'false');
    const { noaaClimateGetBillionDollarDisasters: strict } = await import(
      '@/mcp-server/tools/definitions/noaa-climate-get-billion-dollar-disasters.tool.js'
    );
    expect(z.toJSONSchema(strict.input).properties?.limit).toMatchObject({ maximum: 100 });
    for (const summary of [false, true]) {
      const failure = await contractFailure(strict, { summary, limit: 101 });
      expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(failure.text).toContain('100');
      for (const limit of [0, -1, 1.5, 'abc'])
        expect(strict.input.safeParse({ limit }).success).toBe(false);
    }
  });

  it('bounds state matching CPU across whitespace shapes', () => {
    const state = z
      .object({ pattern: z.string() })
      .parse(z.toJSONSchema(billionDollarDisasters.input).properties?.state);
    const pattern = new RegExp(state.pattern);
    for (const size of [5_000, 20_000, 80_000, 320_000]) {
      for (const text of [
        `${' '.repeat(size)}!`,
        `${'\uFEFF\u2028'.repeat(size / 2)}C1`,
        `${' '.repeat(size)}CA\n`,
        `${' \n'.repeat(size / 2)}CA`,
      ]) {
        const start = process.threadCpuUsage();
        for (let i = 0; i < 8; i++) pattern.test(text);
        const elapsed = process.threadCpuUsage(start);
        expect(elapsed.user + elapsed.system).toBeLessThan(250_000);
      }
    }
  });
  it.each([false, true])(
    'composes every page notice with clamp and archive on both surfaces (summary=%s)',
    async (summary) => {
      for (const page of ['empty', 'exhausted', 'truncated'] as const) {
        const records = page === 'truncated' ? (summary ? [YEAR_2024] : [HELENE]) : [];
        const totalCount = page === 'empty' ? 0 : 200;
        const offset = page === 'exhausted' ? 200 : 0;
        mockService(
          summary
            ? {
                searchSummaries: vi.fn().mockResolvedValue({
                  ...NATIONAL_SUMMARY_SOURCE,
                  summaries: records,
                  totalCount,
                }),
              }
            : {
                searchEvents: vi.fn().mockResolvedValue({
                  ...NATIONAL_SOURCE,
                  disasters: records,
                  totalCount,
                  disasterTypesInFile: ['Drought'],
                }),
              },
        );
        const response = await runToolContract(billionDollarDisasters, {
          summary,
          limit: 101,
          offset,
          startYear: 2025,
        });
        expect(response.isError).not.toBe(true);
        const output = z
          .object({
            notice: z.string(),
            cap: z.number().optional(),
            exhausted: z.boolean().optional(),
            truncated: z.boolean().optional(),
          })
          .parse(response.structuredContent);
        const text = response.content
          .map((block) => (block.type === 'text' ? block.text : ''))
          .join('\n');
        for (const surface of [output.notice, text]) {
          expect(surface).toContain('Requested limit 101 was clamped to 100');
          expect(surface).toContain('retired');
          expect(surface).toContain('1980–2024');
          expect(surface).not.toContain('finishing its assessment');
          expect(surface).toContain(
            page === 'empty'
              ? 'No records'
              : page === 'exhausted'
                ? 'offset 200'
                : 'Showing records 1–1 of 200',
          );
        }
        if (page === 'truncated') expect(output).toMatchObject({ cap: 100, truncated: true });
        if (page === 'exhausted') expect(output.exhausted).toBe(true);
      }
    },
  );

  it('pages the actual CSV parser at the applied limit through first, second, last and past-end pages', async () => {
    const csv = [
      'Billion-Dollar Disasters 1980–2024',
      'Cost values are in millions of dollars',
      'Name,Disaster,Begin Date,End Date,CPI-Adjusted Cost,Unadjusted Cost,Deaths',
      ...Array.from(
        { length: 205 },
        (_, index) => `Disaster ${index},Drought,20240101,20240102,1200,1000,1`,
      ),
    ].join('\n');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(csv)),
    );
    vi.mocked(getBillionDollarDisastersService).mockReturnValue(
      new BillionDollarDisastersService(),
    );
    const names: string[] = [];
    for (const offset of [0, 100, 200, 300]) {
      const oversized = await runToolContract(billionDollarDisasters, { limit: 101, offset });
      const ordinary = await runToolContract(billionDollarDisasters, { limit: 100, offset });
      const shape = z.object({
        disasters: z.array(z.object({ name: z.string(), cpiAdjustedCostInUsd: z.number() })),
        totalCount: z.number(),
        notice: z.string(),
      });
      const page = shape.parse(oversized.structuredContent);
      expect(page.disasters).toEqual(shape.parse(ordinary.structuredContent).disasters);
      expect(page.totalCount).toBe(205);
      expect(page.disasters).toHaveLength(offset < 200 ? 100 : offset === 200 ? 5 : 0);
      names.push(...page.disasters.map((record) => record.name));
      if (offset === 0)
        expect(page.disasters[0]).toEqual({
          name: 'Disaster 0',
          cpiAdjustedCostInUsd: 1_200_000_000,
        });
      expect(page.notice).toContain('retired');
    }
    expect(names).toEqual(Array.from({ length: 205 }, (_, index) => `Disaster ${index}`));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('runs the summary parser and nested national tallies with an oversized limit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(TIME_SERIES_US_CSV)),
    );
    vi.mocked(getBillionDollarDisastersService).mockReturnValue(
      new BillionDollarDisastersService(),
    );
    const response = await runToolContract(billionDollarDisasters, { summary: true, limit: 101 });
    expect(response.structuredContent).toMatchObject({
      totalCount: 3,
      notice: expect.stringContaining('clamped to 100'),
    });
    expect(response.structuredContent).toMatchObject({
      summaries: expect.arrayContaining([
        {
          year: 2024,
          byDisasterType: expect.arrayContaining([
            expect.objectContaining({ disasterType: 'All Disasters', costInUsd: 182_700_000_000 }),
          ]),
        },
      ]),
    });
    expect(
      response.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n'),
    ).toContain('$182,700,000,000 USD');
  });

  it.each([0, -1, 1.5, 'abc', Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid limit %s before service access',
    async (limit) => {
      const failure = await contractFailure(billionDollarDisasters, { limit });
      expect(failure.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(failure.text).toContain('limit');
      expect(getBillionDollarDisastersService).not.toHaveBeenCalled();
    },
  );
  it.each([false, true])(
    'discloses the retired archive on both surfaces (summary=%s)',
    async (summary) => {
      const response = await runToolContract(billionDollarDisasters, { summary });
      expect(response.isError).not.toBe(true);
      expect(response.structuredContent).toMatchObject({
        notice: expect.stringContaining('retired'),
      });
      expect(response.structuredContent).toMatchObject({
        notice: expect.stringContaining('1980–2024'),
      });
      expect(
        response.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n'),
      ).toContain('retired');
    },
  );

  it('advertises the state pattern and rejects invalid state shapes during parsing', () => {
    const schema = z.toJSONSchema(billionDollarDisasters.input);
    expect(schema.properties?.state).toMatchObject({ pattern: '^\\s*[A-Za-z]{2}\\s*$' });
    for (const state of ['', ' ', 'C', 'CAL', 'California', 'C1']) {
      expect(billionDollarDisasters.input.safeParse({ state }).success).toBe(false);
    }
  });

  it.each([false, true])(
    'keeps unknown_state and its recovery on both surfaces (summary=%s)',
    async (summary) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('<html>No export</html>', { status: 404 })),
      );
      vi.mocked(getBillionDollarDisastersService).mockReturnValue(
        new BillionDollarDisastersService(),
      );
      const failure = await contractFailure(billionDollarDisasters, { summary, state: ' zz ' });
      expect(failure.code).toBe(JsonRpcErrorCode.NotFound);
      expect(failure.data.reason).toBe('unknown_state');
      expect(failure.data.recovery?.hint).toContain('Try another two-letter code');
      expect(failure.text).toContain('unknown_state');
      expect(failure.text).toContain('Try another two-letter code');
      expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain(
        summary ? 'time-series-ZZ.csv' : 'events-ZZ.csv',
      );
    },
  );

  it.each([false, true])(
    'clamps the bulk service page while preserving notices (summary=%s)',
    async (summary) => {
      const ctx = createMockContext({ errors: billionDollarDisasters.errors });
      const log = vi.spyOn(ctx.log, 'info');
      await billionDollarDisasters.handler(parse({ summary, limit: 101 }), ctx);
      const service = getBillionDollarDisastersService();
      expect(summary ? service.searchSummaries : service.searchEvents).toHaveBeenCalledWith(
        { limit: 100, offset: 0 },
        expect.anything(),
      );
      expect(getEnrichment(ctx).notice).toContain('Requested limit 101 was clamped to 100.');
      expect(getEnrichment(ctx).notice).toContain('retired');
      expect(log).toHaveBeenCalledWith('Read page limit clamped', {
        toolName: 'noaa_climate_get_billion_dollar_disasters',
        requestedLimit: 101,
        appliedLimit: 100,
      });
    },
  );
  it('notices an empty result and says what the export covers', async () => {
    mockService({
      searchEvents: vi.fn().mockResolvedValue({
        ...NATIONAL_SOURCE,
        disasters: [],
        totalCount: 0,
        disasterTypesInFile: ['Drought'],
      }),
    });
    const { ctx, result } = run({ startYear: 2026 });
    await result;

    const notice = getEnrichment(ctx).notice as string;
    expect(notice).toContain('1980–2024');
    expect(notice).toContain('past the end');
  });

  it('explains the dollar unit when a cost floor emptied the page', async () => {
    mockService({
      searchEvents: vi.fn().mockResolvedValue({
        ...NATIONAL_SOURCE,
        disasters: [],
        totalCount: 0,
        disasterTypesInFile: ['Drought'],
      }),
    });
    const { ctx, result } = run({ minCostInUsd: 1000 });
    await result;

    // A caller thinking in millions passes 1000 and means a billion.
    expect(getEnrichment(ctx).notice as string).toContain('$1,000');
    expect(getEnrichment(ctx).notice as string).toContain('1e9 for one billion');
  });

  it('discloses truncation when more matches exist beyond the page', async () => {
    mockService({
      searchEvents: vi.fn().mockResolvedValue({
        ...NATIONAL_SOURCE,
        disasters: [HELENE],
        totalCount: 403,
        disasterTypesInFile: ['Tropical Cyclone'],
      }),
    });
    const { ctx, result } = run({ limit: 1 });
    await result;

    const enrichment = getEnrichment(ctx);
    expect(enrichment.truncated).toBe(true);
    expect(enrichment.shown).toBe(1);
    expect(enrichment.cap).toBe(1);
    expect(enrichment.totalCount).toBe(403);
  });

  it('flags a page whose offset ran past the end of a non-empty match set', async () => {
    mockService({
      searchEvents: vi.fn().mockResolvedValue({
        ...NATIONAL_SOURCE,
        disasters: [],
        totalCount: 6,
        disasterTypesInFile: ['Drought'],
      }),
    });
    const { ctx, result } = run({ offset: 99 });
    await result;

    const enrichment = getEnrichment(ctx);
    expect(enrichment.exhausted).toBe(true);
    expect(enrichment.notice as string).toContain('offset 99');
    expect(enrichment).not.toHaveProperty('truncated');
  });

  it('writes exactly one notice, never stacking the empty and truncated branches', async () => {
    mockService({
      searchEvents: vi.fn().mockResolvedValue({
        ...NATIONAL_SOURCE,
        disasters: [HELENE],
        totalCount: 1,
        disasterTypesInFile: ['Tropical Cyclone'],
      }),
    });
    const { ctx, result } = run({});
    await result;

    const enrichment = getEnrichment(ctx);
    expect(enrichment.notice).toContain('retired');
    expect(enrichment).not.toHaveProperty('truncated');
    expect(enrichment).not.toHaveProperty('exhausted');
  });
});
