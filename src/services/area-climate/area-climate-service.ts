/**
 * @fileoverview Keyless NCEI Climate at a Glance time-series client with
 * single-flight 6-hour caching and caller-cancellation isolation.
 * @module services/area-climate/area-climate-service
 */

import { type Context, z } from '@cyanheads/mcp-ts-core';
import { McpError, notFound, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import {
  BoundedCache,
  fetchWithTimeout,
  requestContextService,
  withRetry,
} from '@cyanheads/mcp-ts-core/utils';
import { explainUpstreamFailure, isHtmlPage } from '@/services/upstream-failure.js';
import { resolveAreaClimateTarget } from './locations.js';
import { parseAreaClimateSeries, summarizeAreaClimateYear } from './stats.js';
import type {
  AreaClimateQuery,
  AreaClimateResult,
  ParsedAreaClimateSeries,
  ResolvedAreaClimateTarget,
} from './types.js';

export const AREA_CLIMATE_BASE_URL =
  'https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance';

const ATTEMPT_TIMEOUT_MS = 20_000;

/**
 * Total retry budget across attempts and backoffs so hung upstreams settle as
 * this server's classified `Timeout` well before a 60 s MCP client timeout.
 */
const DEADLINE_MS = 45_000;

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX_BYTES = 8 * 1024 * 1024;
const CACHE_MAX_ENTRIES = 500;

const US_CITATION =
  'NOAA National Centers for Environmental Information (NCEI), nClimDiv Climate at a Glance (doi:10.7289/V5M32STR)';

const GLOBAL_CITATION =
  'NOAA National Centers for Environmental Information (NCEI), Climate at a Glance: Global Time Series (https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance/global/time-series)';

const RawDescriptionSchema = z.object({
  title: z.string().min(1),
  units: z.string().nullable().optional(),
  base_period: z.string().nullable().optional(),
  base_period_average: z.number().nullable().optional(),
});

const RawDataPointSchema = z.object({
  value: z.number().nullable().optional(),
  departure: z.number().nullable().optional(),
  pctavg: z.number().nullable().optional(),
});

const RawAreaClimateResponseSchema = z.object({
  description: RawDescriptionSchema,
  data: z.record(z.string(), RawDataPointSchema.nullable()),
});

/** Parse and validate one 200 response body from NCEI Climate at a Glance. */
function parseUpstreamBody(
  text: string,
  target: ResolvedAreaClimateTarget,
  query: AreaClimateQuery,
): ParsedAreaClimateSeries {
  if (isHtmlPage(text)) {
    throw serviceUnavailable(
      'NCEI Climate at a Glance returned an HTML page instead of JSON.',
      undefined,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch (cause) {
    throw serviceUnavailable(
      'NCEI Climate at a Glance returned a response that is not valid JSON.',
      undefined,
      { cause },
    );
  }

  const validated = RawAreaClimateResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw serviceUnavailable(
      'NCEI Climate at a Glance returned a JSON response in an unexpected shape.',
      { retryable: false },
      { cause: validated.error },
    );
  }

  return parseAreaClimateSeries(
    validated.data.description,
    validated.data.data,
    target.scope,
    query.parameter,
    query.month,
  );
}

/** Client for NCEI Climate at a Glance time-series JSON endpoints. */
export class AreaClimateService {
  private readonly baseUrl: string;
  private readonly cache: BoundedCache<ParsedAreaClimateSeries>;

  constructor(baseUrl = AREA_CLIMATE_BASE_URL) {
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
    this.cache = new BoundedCache<ParsedAreaClimateSeries>({
      name: 'noaa-area-climate',
      maxBytes: CACHE_MAX_BYTES,
      maxEntries: CACHE_MAX_ENTRIES,
      ttlMs: CACHE_TTL_MS,
    });
  }

  /**
   * Resolve, fetch (or read from the 6-hour cache), and summarize an area
   * climate time series.
   */
  async getAreaClimate(query: AreaClimateQuery, ctx: Context): Promise<AreaClimateResult> {
    const target = resolveAreaClimateTarget(query);
    const cacheKey = `${target.path}${target.queryString}`;

    // The cache loader receives its own signal so one caller cancelling never
    // aborts concurrent waiters on the same key; ctx.signal still cancels this
    // caller immediately via getOrLoad's options.
    const parsed = await this.cache.getOrLoad(
      cacheKey,
      (loaderSignal) => this.fetchSeries(target, query, loaderSignal, ctx),
      { signal: ctx.signal },
    );

    const summary = summarizeAreaClimateYear(parsed, query.year);

    return {
      locationId: target.locationId,
      ...(target.normalizedFrom !== undefined && { normalizedFrom: target.normalizedFrom }),
      scope: target.scope,
      parameter: query.parameter,
      month: query.month,
      months: query.months,
      title: parsed.title,
      ...(parsed.units !== undefined && { units: parsed.units }),
      ...(parsed.basePeriod !== undefined && { basePeriod: parsed.basePeriod }),
      ...(parsed.basePeriodAverage !== undefined && {
        basePeriodAverage: parsed.basePeriodAverage,
      }),
      ...(parsed.trendPerDecade !== undefined && { trendPerDecade: parsed.trendPerDecade }),
      summary,
      series: parsed.entries.map((entry) => ({ ...entry })),
      citation: target.scope === 'global' ? GLOBAL_CITATION : US_CITATION,
      isContiguousUs: target.isContiguousUs,
      isDistrictOfColumbia: target.isDistrictOfColumbia,
    };
  }

  /** Fetch and parse one cache-miss series under a single 45 s retry budget. */
  private fetchSeries(
    target: ResolvedAreaClimateTarget,
    query: AreaClimateQuery,
    loaderSignal: AbortSignal,
    ctx: Context,
  ): Promise<ParsedAreaClimateSeries> {
    const url = `${this.baseUrl}${target.path}${target.queryString}`;
    const operation = 'NCEI Climate at a Glance request';
    const retryCtx = requestContextService.createRequestContext({
      operation: 'areaClimate.get',
      parentContext: ctx,
    });

    return withRetry(
      async ({ signal, remainingMs }) => {
        ctx.log.debug('Fetching NCEI Climate at a Glance series', {
          locationId: target.locationId,
          scope: target.scope,
          parameter: query.parameter,
          month: query.month,
          months: query.months,
        });

        let text: string;
        try {
          const response = await fetchWithTimeout(
            url,
            Math.min(ATTEMPT_TIMEOUT_MS, remainingMs),
            retryCtx,
            {
              signal,
              expectedStatuses: [404],
            },
          );
          text = await response.text();
        } catch (error) {
          if (error instanceof McpError && error.data?.status === 404) {
            throw notFound(
              `NCEI Climate at a Glance has no ${query.parameter} series for ${target.locationId} (month ${query.month}, ${query.months}-month window). Connecticut counties use legacy FIPS codes (FIPS:09001–09015), and NCEI uses current Census codes for renamed counties such as Oglala Lakota County, SD (FIPS:46102 vs CDO FIPS:46113) and Alaska Kusilvak/Chugach/Copper River boroughs.`,
              { reason: 'location_not_found', locationId: target.locationId, scope: target.scope },
              { cause: error },
            );
          }
          throw explainUpstreamFailure(error, operation);
        }

        return parseUpstreamBody(text, target, query);
      },
      {
        operation,
        context: retryCtx,
        baseDelayMs: 1000,
        deadlineMs: DEADLINE_MS,
        signal: loaderSignal,
      },
    );
  }
}

// --- Init/accessor pattern ---

let _service: AreaClimateService | undefined;

/** Initialize the singleton {@link AreaClimateService} during server setup. */
export function initAreaClimateService(baseUrl?: string): void {
  _service = new AreaClimateService(baseUrl);
}

/** Return the initialized {@link AreaClimateService} singleton. */
export function getAreaClimateService(): AreaClimateService {
  if (!_service) {
    throw new Error(
      'AreaClimateService not initialized — call initAreaClimateService() in setup()',
    );
  }
  return _service;
}
