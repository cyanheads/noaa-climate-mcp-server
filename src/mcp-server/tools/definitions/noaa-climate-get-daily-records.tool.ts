/**
 * @fileoverview Official daily weather records (record high, lowest high,
 * record low, highest low, max precipitation, max snowfall) from NOAA/RCC-ACIS
 * Web Services (`StnData`) using bundled 428-station ThreadEx multi-station
 * historical threads or direct ThreadEx / GHCN-Daily station IDs. Keyless.
 * @module mcp-server/tools/definitions/noaa-climate-get-daily-records
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { upstreamOutageReason } from '@/mcp-server/tools/definitions/shared/upstream-availability.js';
import { getAcisService } from '@/services/acis/acis-service.js';
import { matchThreadExCity } from '@/services/acis/matcher.js';
import {
  ACIS_ELEMENTS,
  ALL_TIME_TIE_LIMIT,
  isValidMonthDay,
  parseAcisStationId,
} from '@/services/acis/records.js';
import type { DailyRecordsResult } from '@/services/acis/types.js';

const TOOL_NAME = 'noaa_climate_get_daily_records';

const UNCHANGED_ON_RETRY = {
  retryable: false,
  recovery: {
    hint: 'Do not retry the same call unchanged because ACIS returned a malformed or non-retryable response. For single-station daily observations, try noaa_climate_get_daily_summaries.',
  },
};

const temperatureExtremeSchema = z
  .object({
    value: z.number().describe('Extreme daily temperature in degrees Fahrenheit (°F).'),
    dates: z
      .array(z.string())
      .describe('ISO calendar dates (YYYY-MM-DD) matching this extreme, most recent first.'),
    tiesTruncated: z
      .literal(true)
      .optional()
      .describe(
        'True in all-time mode when all 100 ACIS summary slots tied on this extreme, meaning additional tied dates may exist. Omitted otherwise.',
      ),
  })
  .describe('A daily temperature extreme in °F with all tied dates.');

const moistureExtremeSchema = z
  .object({
    value: z
      .number()
      .optional()
      .describe(
        'Extreme daily total in inches (in). Omitted when trace is true; 0 when no measurable or trace amount was recorded (in all-time mode, ACIS ranks trace with 0.0).',
      ),
    trace: z
      .literal(true)
      .optional()
      .describe(
        'True in calendar-date mode when trace ("T") is the highest observation recorded on the date (no measurable amount > 0). Omitted otherwise.',
      ),
    dates: z
      .array(z.string())
      .describe(
        'ISO calendar dates (YYYY-MM-DD) matching this extreme, most recent first. Empty when value is 0.',
      ),
    tiesTruncated: z
      .literal(true)
      .optional()
      .describe(
        'True in all-time mode when all 100 ACIS summary slots tied on this non-zero extreme, meaning additional tied dates may exist. Omitted otherwise.',
      ),
  })
  .describe('A daily precipitation or snowfall extreme in inches (or trace) with tied dates.');

const elementCoverageSchema = z
  .object({
    start: z.string().describe('Earliest valid observation date (YYYY-MM-DD) reported by ACIS.'),
    end: z.string().describe('Latest valid observation date (YYYY-MM-DD) reported by ACIS.'),
    observedYears: z
      .number()
      .int()
      .optional()
      .describe(
        'Years with a usable single-day observation on the requested calendar date. Present in calendar_date mode only.',
      ),
    missingYears: z
      .number()
      .int()
      .optional()
      .describe(
        'Years with missing ("M") or subsequent-accumulated ("S") cells on the requested calendar date inside the element valid date range (leading and trailing out-of-range missing rows excluded). Present in calendar_date mode only.',
      ),
    excludedAccumulatedCount: z
      .number()
      .int()
      .optional()
      .describe(
        'Count of multi-day accumulated ("A"-suffixed) cells excluded from single-day extremes for this element. Omitted when 0.',
      ),
  })
  .describe('Valid period of record and completeness counts for one climate element.');

/** Render one temperature extreme row for `format()`. */
function formatTemperatureExtreme(
  label: string,
  extreme: z.infer<typeof temperatureExtremeSchema>,
  unit: string,
): string {
  const dates = extreme.dates.length > 0 ? extreme.dates.join(', ') : '—';
  const truncated = extreme.tiesTruncated
    ? ` (tiesTruncated: true; capped at ${ALL_TIME_TIE_LIMIT} dates)`
    : '';
  return `- **${label}:** ${extreme.value} ${unit} (${dates})${truncated}`;
}

/** Render one moisture extreme row for `format()`, preserving every populated field. */
function formatMoistureExtreme(
  label: string,
  extreme: z.infer<typeof moistureExtremeSchema>,
  unit: string,
): string {
  const amountParts: string[] = [];
  if (extreme.value !== undefined) amountParts.push(`${extreme.value} ${unit}`);
  if (extreme.trace) amountParts.push('trace');
  const amount = amountParts.length > 0 ? amountParts.join(' / ') : '—';
  const dates = extreme.dates.length > 0 ? ` (${extreme.dates.join(', ')})` : '';
  const truncated = extreme.tiesTruncated
    ? ` (tiesTruncated: true; capped at ${ALL_TIME_TIE_LIMIT} dates)`
    : '';
  return `- **${label}:** ${amount}${dates}${truncated}`;
}

/** Render one per-element valid-date-range row for `format()`. */
function formatCoverageRow(elem: string, coverage: z.infer<typeof elementCoverageSchema>): string {
  const observed = coverage.observedYears !== undefined ? String(coverage.observedYears) : '—';
  const missing = coverage.missingYears !== undefined ? String(coverage.missingYears) : '—';
  const accum =
    coverage.excludedAccumulatedCount !== undefined
      ? String(coverage.excludedAccumulatedCount)
      : '—';
  return `| ${elem} | ${coverage.start} | ${coverage.end} | ${observed} | ${missing} | ${accum} |`;
}

export const noaaClimateGetDailyRecords = tool(TOOL_NAME, {
  title: 'Get NOAA Daily Weather Records',
  description:
    'Query official daily weather extremes — record high, lowest high, record low, highest low, max precipitation, and max snowfall — from NOAA/RCC-ACIS Web Services (StnData) in a single keyless request. Pass city and a two-letter US state postal code to resolve against the bundled 428-station ThreadEx v21.2 catalog of multi-station historical city threads (stitching pre-relocation downtown and airport eras), or pass stationId directly for a ThreadEx ID (e.g. DENthr, PFIP1thr) or a GHCN-Daily ID (e.g. USW00024233 or GHCND:USW00024233). Pass month and day for one calendar date across all available years (February 29 supported), or omit both for all-time single-day extremes over the period of record. Values stay in native ACIS units (°F for temperature, in for precipitation and snowfall), multi-day accumulated ("A"-suffixed) totals are excluded and disclosed, and multi-station cities fail as ambiguous_city listing every candidate stationId instead of guessing.',
  annotations: { readOnlyHint: true, openWorldHint: true },

  input: z.object({
    city: z
      .string()
      .min(1, 'City name must not be empty.')
      .refine((v) => v.trim().length > 0, 'City name must not be empty.')
      .optional()
      .describe(
        'US city or ThreadEx metro name to resolve with state against the 428 bundled ThreadEx v21.2 stations (e.g. "Denver", "St. Louis", "Ft. Lauderdale", "LaGuardia"). Requires state; omit when stationId is set.',
      ),
    state: z
      .string()
      .regex(/^\s*[A-Za-z]{2}\s*$/, 'Use a two-letter US postal code such as "CO" for Colorado.')
      .optional()
      .describe(
        'Two-letter US state or territory postal code (e.g. "CO", "MO", "DC", "PR", "GU"). Requires city; omit when stationId is set.',
      ),
    stationId: z
      .string()
      .min(1, 'Station ID must not be empty.')
      .refine((v) => v.trim().length > 0, 'Station ID must not be empty.')
      .optional()
      .describe(
        'Direct station ID: a ThreadEx ID (e.g. "DENthr", "PFIP1thr"; optional " 9" or " thrdx" suffix stripped and prefix uppercased) or an 11-character GHCN-Daily ID (e.g. "USW00024233" or "GHCND:USW00024233"; GHCND: prefix stripped, all-lowercase IDs uppercased, mixed-case legacy IDs preserved). Other namespaces such as COOP: are rejected. Omit city and state when set.',
      ),
    month: z
      .number()
      .int()
      .min(1)
      .max(12)
      .optional()
      .describe(
        'Calendar month (1–12) for calendar-date extremes. Requires day; omit both month and day for all-time single-day extremes.',
      ),
    day: z
      .number()
      .int()
      .min(1)
      .max(31)
      .optional()
      .describe(
        'Calendar day of month (1–31), validated against the Gregorian calendar (February 29 supported; invalid dates such as 02-30 or 04-31 fail). Requires month; omit both for all-time extremes.',
      ),
  }),

  output: z.object({
    mode: z
      .enum(['calendar_date', 'all_time'])
      .describe(
        'Lookup mode: "calendar_date" for one month and day across years, or "all_time" for period-of-record daily extremes.',
      ),
    stationId: z
      .string()
      .describe(
        'Canonical bare ACIS station ID queried (e.g. "DENthr", "PFIP1thr", "USW00024233").',
      ),
    stationName: z
      .string()
      .optional()
      .describe('Station name returned by ACIS (e.g. "Denver Area"). Omitted if ACIS omits it.'),
    state: z
      .string()
      .optional()
      .describe('Two-letter state or territory postal code returned by ACIS. Omitted if absent.'),
    isThreaded: z
      .boolean()
      .describe(
        'True when the queried station is a ThreadEx multi-station historical thread stitching pre-relocation city records; false for a single GHCN-Daily station.',
      ),
    month: z
      .number()
      .int()
      .optional()
      .describe('Requested calendar month (1–12). Present in calendar_date mode only.'),
    day: z
      .number()
      .int()
      .optional()
      .describe('Requested calendar day (1–31). Present in calendar_date mode only.'),
    units: z
      .object({
        temperature: z.literal('°F').describe('Native ACIS temperature unit (°F).'),
        precipitation: z.literal('in').describe('Native ACIS precipitation unit (in).'),
        snowfall: z.literal('in').describe('Native ACIS snowfall unit (in).'),
      })
      .describe('Native ACIS measurement units used by every extreme below (unconverted).'),
    recordHigh: temperatureExtremeSchema
      .optional()
      .describe(
        'Highest daily maximum temperature (maxt max, °F). Omitted when maxt is unavailable.',
      ),
    lowestHigh: temperatureExtremeSchema
      .optional()
      .describe(
        'Lowest daily maximum temperature (maxt min, °F). Omitted when maxt is unavailable.',
      ),
    recordLow: temperatureExtremeSchema
      .optional()
      .describe(
        'Lowest daily minimum temperature (mint min, °F). Omitted when mint is unavailable.',
      ),
    highestLow: temperatureExtremeSchema
      .optional()
      .describe(
        'Highest daily minimum temperature (mint max, °F). Omitted when mint is unavailable.',
      ),
    maxPrecipitation: moistureExtremeSchema
      .optional()
      .describe(
        'Greatest daily precipitation (pcpn max, in, or trace). Omitted when pcpn is unavailable.',
      ),
    maxSnowfall: moistureExtremeSchema
      .optional()
      .describe(
        'Greatest daily snowfall (snow max, in, or trace). Omitted when snow is unavailable.',
      ),
    validDateRange: z
      .object({
        maxt: elementCoverageSchema
          .optional()
          .describe(
            'Period of record and calendar-date year counts for daily maximum temperature (maxt).',
          ),
        mint: elementCoverageSchema
          .optional()
          .describe(
            'Period of record and calendar-date year counts for daily minimum temperature (mint).',
          ),
        pcpn: elementCoverageSchema
          .optional()
          .describe(
            'Period of record and calendar-date year counts for daily precipitation (pcpn).',
          ),
        snow: elementCoverageSchema
          .optional()
          .describe('Period of record and calendar-date year counts for daily snowfall (snow).'),
      })
      .describe(
        'Per-element valid date ranges reported by ACIS (with calendar-date completeness counts).',
      ),
  }),

  enrichment: {
    effectiveQuery: z
      .string()
      .describe('The resolved ACIS station ID, mode, and date range that were sent to StnData.'),
    notice: z
      .string()
      .optional()
      .describe(
        'Disclosures on station ID normalization, ThreadEx vs single-station provenance, excluded multi-day accumulated ("A") values, 100-date all-time tie truncation, ACIS all-time zero/trace ambiguity, and unavailable elements.',
      ),
  },

  errors: [
    {
      reason: 'validation_error',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Location inputs are missing or conflicting, month/day is partial or not a real Gregorian date, stationId is malformed or uses an unsupported prefix, or ACIS rejected a parameter.',
      recovery:
        'Provide either city and two-letter state together or stationId alone, pair month and day on a valid Gregorian date (or omit both for all-time extremes), and use a ThreadEx or GHCN-Daily station ID.',
    },
    {
      reason: 'ambiguous_city',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Multiple bundled ThreadEx stations in the requested state match the city query.',
      recovery:
        'Re-call noaa_climate_get_daily_records with stationId set to one of the listed candidate ThreadEx IDs, or pass a more specific metro name.',
    },
    {
      reason: 'location_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No bundled ThreadEx station in the requested state matched the city query.',
      recovery:
        'Choose one of the listed ThreadEx stations for that state, or locate a nearby GHCN-Daily station with noaa_climate_find_stations and pass its ID as stationId.',
    },
    {
      reason: 'station_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'ACIS does not recognize the requested stationId (HTTP 200 {"error":"Unknown sId"}).',
      recovery:
        'Verify the station ID with noaa_climate_find_stations (datasetId GHCND), or query by city and two-letter state to resolve a ThreadEx location.',
      thrownBy: 'service',
    },
    {
      reason: 'rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'The ACIS web service throttled the request (HTTP 429).',
      retryable: true,
      recovery:
        'Pause a few seconds, run fewer concurrent daily-records calls, and retry the same request.',
    },
    {
      reason: 'service_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The ACIS web service is unreachable, returned a 5xx error other than 504, or returned HTML or malformed JSON. HTTP 504 and timeouts bubble as Timeout.',
      retryable: true,
      recovery:
        'Wait a moment and retry the same call; for single-station daily observations, noaa_climate_get_daily_summaries queries NCEI directly.',
    },
  ],

  async handler(input, ctx) {
    const { city, state, stationId: rawStationId, month, day } = input;
    let locationTarget:
      | { readonly kind: 'stationId'; readonly rawStationId: string }
      | { readonly kind: 'city'; readonly cityQuery: string; readonly normalizedState: string };

    if (rawStationId !== undefined) {
      if (city !== undefined || state !== undefined) {
        throw ctx.fail(
          'validation_error',
          'Pass either stationId alone or city and state together, not both.',
        );
      }
      locationTarget = { kind: 'stationId', rawStationId };
    } else {
      if (city === undefined && state === undefined) {
        throw ctx.fail('validation_error', 'Provide either city and state together or stationId.');
      }
      if (city === undefined) {
        throw ctx.fail('validation_error', 'city is required alongside state.');
      }
      if (state === undefined) {
        throw ctx.fail(
          'validation_error',
          'state (two-letter postal code) is required alongside city.',
        );
      }
      locationTarget = {
        kind: 'city',
        cityQuery: city.trim(),
        normalizedState: state.trim().toUpperCase(),
      };
    }

    const calendarDate = month !== undefined && day !== undefined ? { month, day } : undefined;
    if ((month !== undefined) !== (day !== undefined)) {
      throw ctx.fail(
        'validation_error',
        'Pass both month and day for a calendar-date record, or omit both for all-time records.',
      );
    }
    if (calendarDate && !isValidMonthDay(calendarDate.month, calendarDate.day)) {
      const mm = String(calendarDate.month).padStart(2, '0');
      const dd = String(calendarDate.day).padStart(2, '0');
      throw ctx.fail('validation_error', `${mm}-${dd} is not a valid Gregorian calendar date.`, {
        month: calendarDate.month,
        day: calendarDate.day,
      });
    }

    const notices: string[] = [];
    let stationId: string;
    let knownStartYear: number | undefined;

    if (locationTarget.kind === 'stationId') {
      const parsedId = parseAcisStationId(locationTarget.rawStationId);
      if (!parsedId) {
        throw ctx.fail(
          'validation_error',
          `Invalid stationId "${locationTarget.rawStationId}". Use a ThreadEx ID (such as DENthr or PFIP1thr) or an 11-character GHCN-Daily ID (such as USW00024233 or GHCND:USW00024233). Other namespaces such as COOP: are not accepted.`,
        );
      }
      stationId = parsedId.sid;
      if (parsedId.normalized) {
        notices.push(
          `Normalized station ID: ${JSON.stringify(locationTarget.rawStationId)} → ${parsedId.sid}.`,
        );
      }
    } else {
      const { cityQuery, normalizedState } = locationTarget;
      const match = matchThreadExCity(cityQuery, normalizedState);

      if (match.kind === 'ambiguous') {
        const candidateList = match.candidates
          .map((candidate) => `${candidate.sid} (${candidate.name})`)
          .join(', ');
        const firstSid = match.candidates[0]?.sid ?? 'DENthr';
        throw ctx.fail(
          'ambiguous_city',
          `Multiple ThreadEx stations in ${normalizedState} match "${cityQuery}": ${candidateList}.`,
          {
            state: normalizedState,
            candidates: match.candidates.map((candidate) => ({
              stationId: candidate.sid,
              name: candidate.name,
              state: candidate.state,
            })),
            recovery: {
              hint: `Re-call ${TOOL_NAME} with stationId set to one of the listed candidates (for example, ${firstSid}), or pass a more specific city name.`,
            },
          },
        );
      }

      if (match.kind === 'not_found') {
        if (match.stateStations.length > 0) {
          const stationList = match.stateStations
            .map((station) => `${station.sid} (${station.name})`)
            .join(', ');
          const exampleSid = match.stateStations[0]?.sid ?? 'DENthr';
          throw ctx.fail(
            'location_not_found',
            `No ThreadEx station in ${normalizedState} matched "${cityQuery}". ThreadEx stations in ${normalizedState}: ${stationList}.`,
            {
              state: normalizedState,
              availableStations: match.stateStations.map((station) => ({
                stationId: station.sid,
                name: station.name,
              })),
              recovery: {
                hint: `Re-call with one of the listed ${normalizedState} ThreadEx stationIds (for example, ${exampleSid}), or find a nearby GHCN-Daily station with noaa_climate_find_stations and pass its ID as stationId.`,
              },
            },
          );
        }
        throw ctx.fail(
          'location_not_found',
          `No ThreadEx stations are bundled for state "${normalizedState}".`,
          {
            state: normalizedState,
            recovery: {
              hint: `Use noaa_climate_find_stations (datasetId GHCND) to locate a nearby GHCN-Daily station in ${normalizedState}, then pass its ID as stationId.`,
            },
          },
        );
      }

      stationId = match.station.sid;
      knownStartYear = match.station.startYear;
    }

    ctx.log.info('Getting daily weather records from ACIS', {
      stationId,
      mode: calendarDate ? 'calendar_date' : 'all_time',
      ...(calendarDate && { month: calendarDate.month, day: calendarDate.day }),
    });

    let result: DailyRecordsResult;
    try {
      result = await getAcisService().getDailyRecords(
        {
          stationId,
          ...(knownStartYear !== undefined && { knownStartYear }),
          ...(calendarDate && { month: calendarDate.month, day: calendarDate.day }),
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
          const override = err.data?.retryable === false ? UNCHANGED_ON_RETRY : undefined;
          throw ctx.fail('service_unavailable', err.message, override, { cause: err });
        }
        if (err.code === JsonRpcErrorCode.InvalidParams) {
          throw ctx.fail('validation_error', err.message, undefined, { cause: err });
        }
      }
      throw err;
    }

    const queryParts = [`station=${result.stationId}`, `mode=${result.mode}`];
    if (result.month !== undefined && result.day !== undefined) {
      queryParts.push(
        `date=${String(result.month).padStart(2, '0')}-${String(result.day).padStart(2, '0')}`,
      );
    }
    queryParts.push(`range=${result.sdate}..${result.edate}`);
    ctx.enrich.echo(queryParts.join(', '));

    if (result.isThreaded) {
      const displayName = result.stationName ? ` (${result.stationName})` : '';
      notices.push(
        `ThreadEx multi-station historical thread ${result.stationId}${displayName} stitches pre-relocation station records; values are in native ACIS units (°F, in).`,
      );
    } else {
      notices.push(
        `Single-station GHCN-Daily record for ${result.stationId} (not a ThreadEx multi-station thread); pre-relocation city records may live under another station or a ThreadEx thread. Values are in native ACIS units (°F, in).`,
      );
    }

    let totalAccum = 0;
    const accumEntries: string[] = [];
    for (const elem of ACIS_ELEMENTS) {
      const count = result.excludedAccumulated[elem];
      if (count && count > 0) {
        totalAccum += count;
        accumEntries.push(`${elem}: ${count}`);
      }
    }
    if (totalAccum > 0) {
      notices.push(
        `Excluded ${totalAccum} multi-day accumulated ("A"-suffixed) value(s) from single-day extremes (${accumEntries.join(', ')}).`,
      );
    }

    if (result.truncatedTieFields.length > 0) {
      notices.push(
        `All-time tie list reached the ${ALL_TIME_TIE_LIMIT}-date ACIS summary limit for ${result.truncatedTieFields.join(', ')}; additional tied dates may exist.`,
      );
    }

    if (result.zeroMoistureSmryFields.length > 0) {
      notices.push(
        `In all-time summary mode, ACIS ranks trace ("T") values with 0.0, so value 0 for ${result.zeroMoistureSmryFields.join(', ')} cannot distinguish zero from trace.`,
      );
    }

    if (result.unavailableElements.length > 0) {
      notices.push(
        `ACIS reports no valid date range for ${result.unavailableElements.join(', ')} at ${result.stationId}; omitted from extremes.`,
      );
    }

    ctx.enrich.notice(notices.join(' '));

    return {
      mode: result.mode,
      stationId: result.stationId,
      ...(result.stationName !== undefined && { stationName: result.stationName }),
      ...(result.state !== undefined && { state: result.state }),
      isThreaded: result.isThreaded,
      ...(result.month !== undefined && { month: result.month }),
      ...(result.day !== undefined && { day: result.day }),
      units: result.units,
      ...(result.recordHigh !== undefined && { recordHigh: result.recordHigh }),
      ...(result.lowestHigh !== undefined && { lowestHigh: result.lowestHigh }),
      ...(result.recordLow !== undefined && { recordLow: result.recordLow }),
      ...(result.highestLow !== undefined && { highestLow: result.highestLow }),
      ...(result.maxPrecipitation !== undefined && { maxPrecipitation: result.maxPrecipitation }),
      ...(result.maxSnowfall !== undefined && { maxSnowfall: result.maxSnowfall }),
      validDateRange: result.validDateRange,
    };
  },

  format(result) {
    const headerParts = [`**Station:** ${escapeMarkdownInline(result.stationId)}`];
    if (result.stationName !== undefined) {
      headerParts.push(`**Name:** ${escapeMarkdownInline(result.stationName)}`);
    }
    if (result.state !== undefined) {
      headerParts.push(`**State:** ${escapeMarkdownInline(result.state)}`);
    }

    const lines: string[] = [
      headerParts.join(' | '),
      `**Mode:** ${result.mode} | **isThreaded:** ${result.isThreaded}`,
      `**Units:** temperature ${result.units.temperature}, precipitation ${result.units.precipitation}, snowfall ${result.units.snowfall}`,
    ];

    if (result.month !== undefined || result.day !== undefined) {
      const mm = result.month !== undefined ? String(result.month).padStart(2, '0') : '—';
      const dd = result.day !== undefined ? String(result.day).padStart(2, '0') : '—';
      lines.push(`**Calendar date:** ${mm}-${dd}`);
    }

    const extremeLines: string[] = [];
    if (result.recordHigh) {
      extremeLines.push(
        formatTemperatureExtreme('Record high', result.recordHigh, result.units.temperature),
      );
    }
    if (result.lowestHigh) {
      extremeLines.push(
        formatTemperatureExtreme('Lowest high', result.lowestHigh, result.units.temperature),
      );
    }
    if (result.recordLow) {
      extremeLines.push(
        formatTemperatureExtreme('Record low', result.recordLow, result.units.temperature),
      );
    }
    if (result.highestLow) {
      extremeLines.push(
        formatTemperatureExtreme('Highest low', result.highestLow, result.units.temperature),
      );
    }
    if (result.maxPrecipitation) {
      extremeLines.push(
        formatMoistureExtreme(
          'Max precipitation',
          result.maxPrecipitation,
          result.units.precipitation,
        ),
      );
    }
    if (result.maxSnowfall) {
      extremeLines.push(
        formatMoistureExtreme('Max snowfall', result.maxSnowfall, result.units.snowfall),
      );
    }

    if (extremeLines.length > 0) {
      lines.push('', '## Extremes', ...extremeLines);
    } else {
      lines.push('', '_No extremes available for this query._');
    }

    const coverageRows: string[] = [];
    for (const elem of ACIS_ELEMENTS) {
      const coverage = result.validDateRange[elem];
      if (coverage) coverageRows.push(formatCoverageRow(elem, coverage));
    }
    if (coverageRows.length > 0) {
      lines.push(
        '',
        '## Valid date ranges',
        '| Element | Start | End | Observed years | Missing years | Excluded accumulated |',
        '|:--------|:------|:----|---------------:|--------------:|---------------------:|',
        ...coverageRows,
      );
    }

    return [{ type: 'text', text: lines.join('\n') }];
  },
});
