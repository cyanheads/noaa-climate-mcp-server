/**
 * @fileoverview Fetch NCEI Climate at a Glance area-averaged climate time
 * series (county, division, state, regional, Contiguous U.S., and global) with
 * rankings, ties, records, and decadal linear trend.
 * @module mcp-server/tools/definitions/noaa-climate-get-area-climate
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { upstreamOutageReason } from '@/mcp-server/tools/definitions/shared/upstream-availability.js';
import { getAreaClimateService } from '@/services/area-climate/area-climate-service.js';
import {
  AREA_CLIMATE_PARAMETERS,
  AREA_CLIMATE_SCOPES,
  type AreaClimateResult,
} from '@/services/area-climate/types.js';

const PROVISIONAL_NOTICE =
  'Recent monthly values in NCEI Climate at a Glance are provisional and subject to revision in subsequent monthly updates.';

const UNCHANGED_ON_RETRY = {
  retryable: false,
  recovery: {
    hint: 'Do not retry the same call unchanged; NCEI returned a non-retryable status or an unexpected JSON schema.',
  },
};

/** Format signed numeric quantities (departures and trends) without emitting `+0`. */
function signedNumber(value: number): string {
  return value > 0 ? `+${value}` : `${value}`;
}

const recordSchema = z
  .object({
    value: z
      .number()
      .describe(
        'Extreme value across all valid years (observed value for U.S. scopes and global pcp; temperature departure in degrees Celsius for global tavg).',
      ),
    years: z
      .array(z.number())
      .describe('All calendar years tied for this extreme value, sorted ascending.'),
  })
  .describe('Series extreme value and every year that tied for it.');

export const noaaClimateGetAreaClimate = tool('noaa_climate_get_area_climate', {
  title: 'Get NOAA Area Climate Time Series',
  description:
    'Fetch NCEI Climate at a Glance area-averaged historical climate time series with rankings, records, and decadal linear trend (since 1895 for the Contiguous U.S. and DC, 1925 for Alaska, 1991 for Hawaii, 1850 for global temperature, and 1979 for global precipitation). Unlike averaging individual stations from noaa_climate_fetch_data, which drifts as the station mix changes over time, these gridded area averages are homogenized and comparable across decades; no API token is required. Supports six scopes: Contiguous U.S. (FIPS:US, 48 states plus DC excluding Alaska and Hawaii), NOAA climate regions (CLIM:101 through CLIM:109), states (e.g. FIPS:53 for Washington, FIPS:11 for DC), climate divisions (e.g. CLIM:5303 for Puget Sound Lowlands, WA), counties (e.g. FIPS:53033 for King County, WA; FIPS:11001 for DC), and global land-and-ocean (globe). Parameters are tavg, tmax, tmin, pcp, hdd, cdd, and pdsi (globe supports tavg and pcp only; Alaska and Hawaii exclude hdd, cdd, and pdsi; pdsi requires months=1). Specify ending month (1–12), window length months (1–60; default 1; months=12 with month=12 is the calendar year), and optional year to summarize (defaults to the latest available year). Returns the full yearly series, OLS linear trend per decade, base-period metadata, and a summary with dual competition ranks (rankHighest and rankLowest), ties, and record highs and lows. Global tavg reports temperature departures in degrees Celsius without an absolute value; hdd, cdd, and pdsi omit a separate units field because NCEI states the scale in the series title. Recent monthly values are provisional and subject to revision.',
  annotations: { readOnlyHint: true, openWorldHint: true },

  input: z.object({
    locationId: z
      .string()
      .min(
        1,
        'Provide a locationId such as FIPS:US, FIPS:53, FIPS:53033, CLIM:108, CLIM:5303, or globe.',
      )
      .describe(
        'Location identifier in CDO format (trimmed; prefix case-insensitive): FIPS:US (Contiguous U.S., 48 states + DC), CLIM:101 through CLIM:109 (NOAA climate regions), two-digit state FIPS (e.g. FIPS:53 for Washington, FIPS:11 for DC), four-digit climate division (e.g. CLIM:5303 for WA division 3), five-digit county FIPS (e.g. FIPS:53033 for King County, WA; FIPS:11001 for DC), or globe (global land and ocean). U.S. territories are not covered.',
      ),
    parameter: z
      .enum(AREA_CLIMATE_PARAMETERS)
      .describe(
        'Climate parameter: tavg (average temperature), tmax (maximum temperature), tmin (minimum temperature), pcp (precipitation), hdd (heating degree days, base 65°F), cdd (cooling degree days, base 65°F), or pdsi (Palmer Drought Severity Index, months=1 only). globe supports tavg and pcp only; Alaska and Hawaii exclude hdd, cdd, and pdsi.',
      ),
    month: z
      .number()
      .int()
      .min(1)
      .max(12)
      .describe(
        'Ending calendar month of the averaging window (1 = January through 12 = December). Month 0 (All Months) is excluded because NCEI disables linear trend calculations across mixed months.',
      ),
    months: z
      .number()
      .int()
      .min(1)
      .max(60)
      .default(1)
      .describe(
        'Window length in months (1–60, default 1). Use months=12 with month=12 for calendar-year averages, months=3 for seasonal windows (e.g. month=8 for Jun–Aug), or months=month for year-to-date. pdsi requires months=1.',
      ),
    year: z
      .number()
      .int()
      .optional()
      .describe(
        'Optional calendar year to summarize and rank within the series (e.g. 2025). Defaults to the latest valid year returned by NCEI.',
      ),
  }),

  output: z.object({
    locationId: z
      .string()
      .describe(
        'Canonical location identifier resolved for this query (e.g. FIPS:53033, CLIM:5303, FIPS:US, globe).',
      ),
    scope: z
      .enum(AREA_CLIMATE_SCOPES)
      .describe(
        'NCEI Climate at a Glance scope queried: national, regional, statewide, divisional, county, or global.',
      ),
    parameter: z
      .enum(AREA_CLIMATE_PARAMETERS)
      .describe('Climate parameter queried: tavg, tmax, tmin, pcp, hdd, cdd, or pdsi.'),
    month: z.number().describe('Ending calendar month of the window (1–12).'),
    months: z.number().describe('Window length in months (1–60).'),
    title: z.string().describe('Series title published by NCEI.'),
    units: z
      .string()
      .optional()
      .describe(
        'Measurement units published by NCEI (e.g. Degrees Fahrenheit, Inches, Degrees Celsius, Millimeters). Omitted when NCEI omits description.units (hdd, cdd, and pdsi).',
      ),
    basePeriod: z
      .string()
      .optional()
      .describe(
        'Baseline period used for departures (1901-2000 for Contiguous U.S./DC and global tavg, 1925-2000 for Alaska, 1991-2020 for Hawaii and global pcp). Omitted if not reported by NCEI.',
      ),
    basePeriodAverage: z
      .number()
      .optional()
      .describe(
        'Mean over basePeriod reported by NCEI. Omitted for global tavg (departures only) and whenever NCEI omits base_period_average.',
      ),
    trendPerDecade: z
      .number()
      .optional()
      .describe(
        'Ordinary least-squares linear trend per decade across all valid years (rounded to 4 decimal places). Computed over departure for global tavg and over value for all other series. Omitted when fewer than 2 valid years exist.',
      ),
    summary: z
      .object({
        year: z.number().describe('Calendar year summarized and ranked.'),
        value: z
          .number()
          .optional()
          .describe(
            'Observed value for year in series units. Omitted for global tavg, which NCEI publishes as departures only.',
          ),
        departure: z
          .number()
          .optional()
          .describe(
            'Departure from basePeriodAverage for year. Always present for global tavg and whenever NCEI reports a base period.',
          ),
        pctAvg: z
          .number()
          .optional()
          .describe(
            'Percent of basePeriodAverage for year (from upstream pctavg). Present on precipitation (pcp) series with a base period; omitted otherwise.',
          ),
        rankHighest: z
          .number()
          .describe(
            'Standard competition rank from highest to lowest (1 = highest/warmest/wettest; 1 + count of valid years strictly greater).',
          ),
        rankLowest: z
          .number()
          .describe(
            'Standard competition rank from lowest to highest (1 = lowest/coolest/driest; 1 + count of valid years strictly less).',
          ),
        totalYears: z
          .number()
          .describe('Count of valid (non-null, finite) years included in rankings and trend.'),
        tiedYears: z
          .array(z.number())
          .describe(
            'Other years (excluding year) with an identical ranked value, sorted ascending. Empty when unique.',
          ),
        recordHigh: recordSchema.describe(
          'Highest valid value in the series and all years tied for it.',
        ),
        recordLow: recordSchema.describe(
          'Lowest valid value in the series and all years tied for it.',
        ),
      })
      .describe(
        'Summary statistics, dual competition ranks, ties, and records for the target year.',
      ),
    series: z
      .array(
        z
          .object({
            year: z.number().describe('Calendar year of the ending month.'),
            value: z
              .number()
              .optional()
              .describe(
                'Observed value in series units. Omitted for global tavg (departures only).',
              ),
            departure: z
              .number()
              .optional()
              .describe('Departure from basePeriodAverage when reported by NCEI.'),
            pctAvg: z
              .number()
              .optional()
              .describe('Percent of basePeriodAverage on precipitation series when reported.'),
          })
          .describe('One valid yearly observation in the series.'),
      )
      .describe('Complete valid yearly time series sorted ascending by year.'),
    citation: z
      .string()
      .describe(
        'Data source citation: nClimDiv doi:10.7289/V5M32STR for U.S. scopes, or NCEI Climate at a Glance Global Time Series URL for globe.',
      ),
  }),

  enrichment: {
    effectiveQuery: z
      .string()
      .describe('Canonical locationId, scope, parameter, month, months, and summarized year.'),
    notice: z
      .string()
      .describe(
        'Provisional monthly update disclosure composed with any locationId normalization, Contiguous U.S. scope, DC county-routing, or omitted-units guidance.',
      ),
  },

  errors: [
    {
      reason: 'validation_error',
      code: JsonRpcErrorCode.ValidationError,
      when: 'locationId is malformed or targets an unsupported U.S. territory, parameter is unsupported for the scope (globe outside tavg/pcp, Alaska/Hawaii with hdd/cdd/pdsi), pdsi is requested with months > 1, or month/months is out of bounds.',
      recovery:
        'Use a supported locationId (FIPS:US, CLIM:101–109, state FIPS:53, division CLIM:5303, county FIPS:53033, DC FIPS:11 or FIPS:11001, or globe), a parameter available for that scope, month 1–12, and months 1–60 (1 for pdsi).',
      thrownBy: 'service',
    },
    {
      reason: 'location_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'NCEI Climate at a Glance returned HTTP 404 for the requested county or climate division.',
      recovery:
        'Verify the county or division code with noaa_climate_find_locations (CNTY or CLIM_DIV). Connecticut counties use legacy FIPS codes (FIPS:09001–09015), and NCEI uses current Census codes for renamed counties (such as Oglala Lakota County, SD 46102 vs CDO FIPS:46113, and Alaska Kusilvak/Chugach/Copper River boroughs).',
      thrownBy: 'service',
    },
    {
      reason: 'year_out_of_range',
      code: JsonRpcErrorCode.NotFound,
      when: 'The requested year is absent from the series or outside its valid period of record.',
      recovery:
        'Omit year to summarize the latest available year, or request a year within the available range named in the error message.',
      thrownBy: 'service',
    },
    {
      reason: 'rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'NCEI Climate at a Glance throttled the request (HTTP 429).',
      retryable: true,
      recovery:
        'Pause a few seconds, reduce concurrent area-climate requests, and retry the same call.',
    },
    {
      reason: 'service_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'NCEI Climate at a Glance is unreachable, returned a 5xx server error other than 504, returned HTML instead of JSON, or answered with an unexpected JSON schema.',
      retryable: true,
      recovery: 'Wait a moment and retry the same call when NCEI Climate at a Glance is available.',
    },
  ],

  async handler(input, ctx) {
    ctx.log.info('Getting area climate time series', {
      locationId: input.locationId,
      parameter: input.parameter,
      month: input.month,
      months: input.months,
      year: input.year,
    });

    let result: AreaClimateResult;
    try {
      result = await getAreaClimateService().getAreaClimate(
        {
          locationId: input.locationId,
          parameter: input.parameter,
          month: input.month,
          months: input.months,
          ...(input.year !== undefined && { year: input.year }),
        },
        ctx,
      );
    } catch (err) {
      if (err instanceof McpError) {
        const outage = upstreamOutageReason(err);
        if (outage === 'rate_limited') {
          const data =
            typeof err.data?.retryAfter === 'number'
              ? { retryAfter: err.data.retryAfter }
              : undefined;
          throw ctx.fail('rate_limited', err.message, data, { cause: err });
        }
        if (outage === 'service_unavailable') {
          const data = err.data?.retryable === false ? UNCHANGED_ON_RETRY : undefined;
          throw ctx.fail('service_unavailable', err.message, data, { cause: err });
        }
        if (err.code === JsonRpcErrorCode.InvalidParams) {
          throw ctx.fail('validation_error', err.message, undefined, { cause: err });
        }
      }
      throw err;
    }

    ctx.enrich.echo(
      `locationId=${result.locationId}, scope=${result.scope}, parameter=${result.parameter}, month=${result.month}, months=${result.months}, year=${result.summary.year}`,
    );

    const notices: string[] = [];
    if (result.normalizedFrom !== undefined) {
      notices.push(
        `Normalized locationId: ${JSON.stringify(result.normalizedFrom)} → ${result.locationId}.`,
      );
    }
    if (result.isContiguousUs) {
      notices.push(
        'FIPS:US covers the Contiguous U.S. (48 states plus DC) and excludes Alaska and Hawaii; query FIPS:02 (Alaska) and FIPS:15 (Hawaii) separately.',
      );
    }
    if (result.isDistrictOfColumbia && result.locationId === 'FIPS:11') {
      notices.push(
        'District of Columbia (FIPS:11) is served through NCEI’s county time series (MD-511) because NCEI publishes no statewide DC series.',
      );
    }
    if (result.units === undefined) {
      notices.push(
        `NCEI omits a separate units field for ${result.parameter}; the series title states the unit or index scale.`,
      );
    }
    notices.push(PROVISIONAL_NOTICE);
    ctx.enrich.notice(notices.join(' '));

    return {
      locationId: result.locationId,
      scope: result.scope,
      parameter: result.parameter,
      month: result.month,
      months: result.months,
      title: result.title,
      ...(result.units !== undefined && { units: result.units }),
      ...(result.basePeriod !== undefined && { basePeriod: result.basePeriod }),
      ...(result.basePeriodAverage !== undefined && {
        basePeriodAverage: result.basePeriodAverage,
      }),
      ...(result.trendPerDecade !== undefined && { trendPerDecade: result.trendPerDecade }),
      summary: result.summary,
      series: result.series,
      citation: result.citation,
    };
  },

  format(result) {
    const lines: string[] = [
      `# ${escapeMarkdownInline(result.title)}`,
      `**Location:** ${escapeMarkdownInline(result.locationId)} | **Scope:** ${result.scope} | **Parameter:** ${result.parameter} | **Window:** ${result.months}-month ending month ${result.month}`,
    ];

    const meta: string[] = [];
    if (result.units !== undefined) meta.push(`**Units:** ${escapeMarkdownInline(result.units)}`);
    if (result.basePeriod !== undefined) {
      meta.push(`**Base period:** ${escapeMarkdownInline(result.basePeriod)}`);
    }
    if (result.basePeriodAverage !== undefined) {
      meta.push(`**Base period average:** ${result.basePeriodAverage}`);
    }
    if (result.trendPerDecade !== undefined) {
      meta.push(`**Linear trend:** ${signedNumber(result.trendPerDecade)}/decade`);
    }
    if (meta.length > 0) lines.push(meta.join(' | '));
    lines.push(`**Citation:** ${escapeMarkdownInline(result.citation)}`);

    const { summary } = result;
    const summaryMetrics: string[] = [];
    if (summary.value !== undefined) summaryMetrics.push(`**Value:** ${summary.value}`);
    if (summary.departure !== undefined) {
      summaryMetrics.push(`**Departure:** ${signedNumber(summary.departure)}`);
    }
    if (summary.pctAvg !== undefined) {
      summaryMetrics.push(`**Percent of average:** ${summary.pctAvg}%`);
    }

    lines.push('', `## Summary (${summary.year})`);
    if (summaryMetrics.length > 0) lines.push(summaryMetrics.join(' | '));
    lines.push(
      `**Rank (highest):** #${summary.rankHighest} of ${summary.totalYears} | **Rank (lowest):** #${summary.rankLowest} of ${summary.totalYears}`,
    );
    lines.push(
      `**Tied years:** ${summary.tiedYears.length > 0 ? summary.tiedYears.join(', ') : 'None'}`,
    );
    lines.push(
      `**Record high:** ${summary.recordHigh.value} (${summary.recordHigh.years.join(', ')}) | **Record low:** ${summary.recordLow.value} (${summary.recordLow.years.join(', ')})`,
    );

    lines.push(
      '',
      `## Time Series (${result.series.length} ${result.series.length === 1 ? 'year' : 'years'})`,
    );
    if (result.series.length === 0) {
      lines.push('_No observations._');
      return [{ type: 'text', text: lines.join('\n') }];
    }

    const hasValue = result.series.some((entry) => entry.value !== undefined);
    const hasDeparture = result.series.some((entry) => entry.departure !== undefined);
    const hasPctAvg = result.series.some((entry) => entry.pctAvg !== undefined);

    const headers = ['Year'];
    const align = ['---:'];
    if (hasValue) {
      headers.push('Value');
      align.push('---:');
    }
    if (hasDeparture) {
      headers.push('Departure');
      align.push('---:');
    }
    if (hasPctAvg) {
      headers.push('% of Avg');
      align.push('---:');
    }

    lines.push(`| ${headers.join(' | ')} |`, `| ${align.join(' | ')} |`);
    for (const entry of result.series) {
      const cells = [`${entry.year}`];
      if (hasValue) cells.push(entry.value !== undefined ? `${entry.value}` : '—');
      if (hasDeparture) {
        cells.push(entry.departure !== undefined ? signedNumber(entry.departure) : '—');
      }
      if (hasPctAvg) cells.push(entry.pctAvg !== undefined ? `${entry.pctAvg}%` : '—');
      lines.push(`| ${cells.join(' | ')} |`);
    }

    return [{ type: 'text', text: lines.join('\n') }];
  },
});
