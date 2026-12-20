/**
 * @fileoverview Query NOAA's Billion-Dollar Weather and Climate Disasters —
 * the retired 1980–2024 archive of US disasters that passed $1B in damage.
 * @module mcp-server/tools/definitions/noaa-climate-get-billion-dollar-disasters
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { upstreamOutageReason } from '@/mcp-server/tools/definitions/shared/upstream-availability.js';
import {
  applyPageLimit,
  pageLimitSchema,
} from '@/mcp-server/tools/definitions/shared/validation.js';
import { getBillionDollarDisastersService } from '@/services/billion-dollar-disasters/billion-dollar-disasters-service.js';
import {
  type BillionDollarSource,
  DISASTER_TYPES,
  type DisasterEventsResult,
  type DisasterSummaryResult,
} from '@/services/billion-dollar-disasters/types.js';

/** The first year NCEI's assessment covers. */
const FIRST_COVERED_YEAR = 1980;

/** NOAA retired this product after calendar year 2024; costs retain the archived adjustment. */
const ARCHIVE_NOTICE =
  'NOAA retired the Billion-Dollar Weather and Climate Disasters product after 2024. The 1980–2024 archive remains available; no later years are added. CPI-adjusted costs retain the archived export’s adjustment, without rebasing to current prices.';

/** Render whole dollars with thousands separators, without depending on locale data. */
function usd(value: number): string {
  return `$${value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

const confidenceBoundsSchema = z
  .object({
    lower75: z
      .number()
      .describe('Lower bound of the 75% confidence interval, in whole US dollars.'),
    upper75: z
      .number()
      .describe('Upper bound of the 75% confidence interval, in whole US dollars.'),
    lower90: z
      .number()
      .describe('Lower bound of the 90% confidence interval, in whole US dollars.'),
    upper90: z
      .number()
      .describe('Upper bound of the 90% confidence interval, in whole US dollars.'),
    lower95: z
      .number()
      .describe('Lower bound of the 95% confidence interval, in whole US dollars.'),
    upper95: z
      .number()
      .describe('Upper bound of the 95% confidence interval, in whole US dollars.'),
  })
  .describe(
    'NCEI’s uncertainty bands around costInUsd, in whole US dollars. Published on the national export only; omitted for a state scope, which reports costRangeInUsd instead.',
  );

export const noaaClimateGetBillionDollarDisasters = tool(
  'noaa_climate_get_billion_dollar_disasters',
  {
    title: 'Get NOAA Billion-Dollar Disasters',
    description:
      'Query NOAA/NCEI’s retired Billion-Dollar Weather and Climate Disasters archive (1980–2024), with CPI-adjusted and unadjusted costs and deaths. No years after 2024 are added; CPI adjustments are preserved from the archive, not rebased to current prices. Every cost is in WHOLE US DOLLARS, converted from each export’s declared unit (declaredCostUnit): millions per event, billions per national year, millions per state year. Default calls return individual disasters; summary=true returns per-year counts and costs by class plus an "All Disasters" total. Filter with startYear/endYear (overlapping disasters included), disasterType (exact NCEI class, e.g. "Tropical Cyclone"), minCostInUsd, and state (two-letter postal code). coveredYears reports the export’s row-derived span and is omitted for DC’s empty event file. Under a state scope, per-event rows carry the NATIONAL cost of disasters that reached that state, never a state share, so summing states double-counts; per-year rows carry a binned range instead of a point estimate. Separate from CDO and noaa_climate_search_storm_events; no token required.',
    annotations: { readOnlyHint: true, openWorldHint: true },

    input: z.object({
      startYear: z
        .number()
        .int()
        .min(FIRST_COVERED_YEAR)
        .optional()
        .describe(
          'Earliest year to include (1980 or later). A disaster whose span reaches into the range is included even when it began earlier. Optional — omit for the whole record.',
        ),
      endYear: z
        .number()
        .int()
        .min(FIRST_COVERED_YEAR)
        .optional()
        .describe(
          'Latest year to include (1980 or later). The retired archive ends in 2024; years past coveredYears.last return no records rather than an error. Optional.',
        ),
      disasterType: z
        .enum(DISASTER_TYPES)
        .optional()
        .describe(
          'Restrict to one NCEI disaster class, written exactly as NCEI writes it. In summary mode this also drops the "All Disasters" total from each year, leaving only the named class. Optional.',
        ),
      state: z
        .string()
        .regex(
          /^\s*[A-Za-z]{2}\s*$/,
          'Use a two-letter US postal code such as "CA" for California.',
        )
        .describe(
          'Two-letter US postal code (e.g. "CA", "TX", "PR") scoping the query to NCEI’s per-state export instead of the national one. Per-event rows then carry the national cost of each disaster that reached the state, not a state share; per-year rows carry a binned cost range instead of a point estimate. Optional.',
        )
        .optional(),
      minCostInUsd: z
        .number()
        .min(0)
        .optional()
        .describe(
          'Floor on CPI-adjusted cost in whole US dollars — 1e9 is one billion. In summary mode this is compared against the year’s "All Disasters" total, or against the named disasterType when one is given; where only a binned range exists, the top of the bin has to clear the floor. Optional.',
        ),
      summary: z
        .boolean()
        .default(false)
        .describe(
          'Return per-year counts and costs by disaster class instead of individual disasters. Defaults to false.',
        ),
      limit: pageLimitSchema(100)
        .default(50)
        .describe(
          'Maximum number of disasters or years to return (1–100). Defaults to 50. Larger positive integers are clamped to 100 with a notice unless NOAA_CLAMP_LIMITS=false.',
        ),
      offset: z
        .number()
        .int()
        .min(0)
        .default(0)
        .describe('Zero-based index of the first matching record to return. Defaults to 0.'),
    }),

    output: z.object({
      mode: z
        .enum(['events', 'summary'])
        .describe(
          'Which shape this response carries: "events" populates disasters, "summary" populates summaries.',
        ),
      scope: z
        .string()
        .describe('"US" for the national record, or the two-letter state code that was requested.'),
      sourceFile: z
        .string()
        .describe('The exact NCEI export this response was read from, e.g. "events-US.csv".'),
      declaredCostUnit: z
        .string()
        .describe(
          'The cost unit this export declares in its own preamble, e.g. "millions of dollars". Every cost below is already in whole US dollars; this names the unit it was converted from.',
        ),
      coveredYears: z
        .object({
          first: z.number().describe('Earliest year present in the export.'),
          last: z
            .number()
            .describe(
              'Latest year present in this archived export. The retired product covers no years after 2024.',
            ),
        })
        .optional()
        .describe(
          'Span of all rows before filtering or paging. Omitted only for the empty DC event export.',
        ),
      costBasis: z
        .literal('national')
        .optional()
        .describe(
          'Present when a state scope is queried in events mode: every cost below is the NATIONAL cost of a disaster that reached the state, not that state’s share of it, so adding states together double-counts. Omitted for the national scope and in summary mode.',
        ),
      disasters: z
        .array(
          z
            .object({
              name: z
                .string()
                .describe('NCEI’s event name, e.g. "Hurricane Helene (September 2024)".'),
              disasterType: z
                .string()
                .describe('One of NCEI’s seven disaster classes, e.g. "Tropical Cyclone".'),
              beginDate: z.string().describe('Event start as an ISO calendar date (YYYY-MM-DD).'),
              endDate: z.string().describe('Event end as an ISO calendar date (YYYY-MM-DD).'),
              cpiAdjustedCostInUsd: z
                .number()
                .describe(
                  'Damage in whole US dollars with the CPI adjustment preserved from the archived NCEI export; not rebased to current prices.',
                ),
              unadjustedCostInUsd: z
                .number()
                .describe('Damage in whole US dollars of the year the disaster occurred.'),
              deaths: z.number().describe('Deaths NCEI attributes to the disaster.'),
            })
            .describe('A single billion-dollar disaster.'),
        )
        .optional()
        .describe('Individual disasters for the requested page. Present when mode is "events".'),
      summaries: z
        .array(
          z
            .object({
              year: z.number().describe('The calendar year these tallies cover.'),
              byDisasterType: z
                .array(
                  z
                    .object({
                      disasterType: z
                        .string()
                        .describe(
                          'One of the seven disaster classes, or "All Disasters" for the year’s total.',
                        ),
                      eventCount: z
                        .number()
                        .describe('Billion-dollar disasters of this class in the year.'),
                      costInUsd: z
                        .number()
                        .optional()
                        .describe(
                          'CPI-adjusted cost in whole US dollars. Omitted for a state scope, where NCEI publishes costRangeInUsd instead of a point estimate.',
                        ),
                      confidenceBoundsInUsd: confidenceBoundsSchema.optional(),
                      costRangeInUsd: z
                        .object({
                          low: z.number().describe('Bottom of the bin, in whole US dollars.'),
                          high: z.number().describe('Top of the bin, in whole US dollars.'),
                        })
                        .optional()
                        .describe(
                          'The cost bin NCEI publishes for a state scope in place of a point estimate. Omitted on the national export.',
                        ),
                    })
                    .describe('One disaster class’s tally within the year.'),
                )
                .describe(
                  'One entry per class the year’s row carries: the seven disaster classes plus the "All Disasters" total, or only the named class when disasterType was set.',
                ),
            })
            .describe('One year of the per-year record.'),
        )
        .optional()
        .describe('Per-year tallies for the requested page. Present when mode is "summary".'),
    }),

    enrichment: {
      totalCount: z
        .number()
        .describe(
          'Records matching every filter across the whole export, before offset and limit.',
        ),
      truncated: z
        .boolean()
        .optional()
        .describe('True when more matches exist beyond this page. Omitted otherwise.'),
      shown: z.number().optional().describe('Records returned on this page. Omitted otherwise.'),
      cap: z.number().optional().describe('The limit that was applied. Omitted otherwise.'),
      exhausted: z
        .boolean()
        .optional()
        .describe(
          'True when offset is past the end of a non-empty match set — the page is empty but matches exist. Omitted otherwise.',
        ),
      notice: z
        .string()
        .optional()
        .describe(
          'Archive retirement and preserved CPI-adjustment disclosure, composed with any clamp, empty-page, exhaustion, or truncation guidance.',
        ),
    },

    errors: [
      {
        reason: 'unknown_state',
        code: JsonRpcErrorCode.NotFound,
        when: 'The state code is well formed but NCEI publishes no export under it.',
        recovery:
          'Try another two-letter code or omit state entirely; the 50 states, DC, PR, VI, and GU have exports.',
        thrownBy: 'service',
      },
      {
        reason: 'invalid_year_range',
        code: JsonRpcErrorCode.ValidationError,
        when: 'startYear is later than endYear, so the range can never match a record.',
        recovery: 'Swap the two values so startYear is the earlier one, then retry the query.',
      },
      {
        reason: 'malformed_export',
        code: JsonRpcErrorCode.SerializationError,
        when: 'The CSV lacks required columns, a recognized cost unit, or valid rows. Only the DC event export may be empty.',
        recovery:
          'The NCEI export changed shape; retry without a state scope, and report the file named in the error if the national export fails too.',
        thrownBy: 'service',
      },
      {
        reason: 'service_unavailable',
        code: JsonRpcErrorCode.ServiceUnavailable,
        when: 'NCEI is unreachable, returns HTML or a server error other than HTTP 504, or the national export is unavailable.',
        retryable: true,
        recovery: 'Wait a moment and retry the same call when the NCEI archive is available.',
      },
    ],

    async handler(input, ctx) {
      ctx.log.info('Querying billion-dollar disasters', {
        summary: input.summary,
        state: input.state,
        disasterType: input.disasterType,
        startYear: input.startYear,
        endYear: input.endYear,
      });

      if (
        input.startYear !== undefined &&
        input.endYear !== undefined &&
        input.startYear > input.endYear
      ) {
        throw ctx.fail(
          'invalid_year_range',
          `startYear ${input.startYear} is after endYear ${input.endYear}.`,
          { startYear: input.startYear, endYear: input.endYear },
        );
      }

      const { limit, notice: clampNotice } = applyPageLimit(
        input.limit,
        100,
        'noaa_climate_get_billion_dollar_disasters',
        ctx,
      );
      const notices: string[] = clampNotice ? [clampNotice] : [];
      const query = {
        ...(input.state !== undefined && { state: input.state }),
        ...(input.startYear !== undefined && { startYear: input.startYear }),
        ...(input.endYear !== undefined && { endYear: input.endYear }),
        ...(input.disasterType !== undefined && { disasterType: input.disasterType }),
        ...(input.minCostInUsd !== undefined && { minCostInUsd: input.minCostInUsd }),
        limit,
        offset: input.offset,
      };

      const service = getBillionDollarDisastersService();
      const scope = input.state === undefined ? 'US' : input.state.trim().toUpperCase();

      let result: DisasterEventsResult | DisasterSummaryResult;
      try {
        result = input.summary
          ? await service.searchSummaries(query, ctx)
          : await service.searchEvents(query, ctx);
      } catch (error) {
        if (!(error instanceof McpError) || upstreamOutageReason(error) !== 'service_unavailable')
          throw error;
        const data =
          error.data?.retryable === false
            ? {
                ...error.data,
                recovery: {
                  hint: 'Do not retry the same call unchanged. Report the unavailable export and HTTP status to the server maintainer.',
                },
              }
            : error.data;
        throw ctx.fail('service_unavailable', error.message, data, { cause: error });
      }
      const shown = 'summaries' in result ? result.summaries.length : result.disasters.length;

      ctx.enrich.total(result.totalCount);

      if (result.totalCount > 0 && input.offset >= result.totalCount) {
        ctx.enrich({ exhausted: true });
        notices.push(
          `Page is empty because offset ${input.offset} is past the end of ${result.totalCount} matching records in ${result.sourceFile}. Lower offset or reset it to 0.`,
        );
      } else if (result.totalCount === 0) {
        notices.push(emptyNotice(input, result));
      } else if (result.totalCount > input.offset + shown) {
        const guidance = `Showing records ${input.offset + 1}–${input.offset + shown} of ${result.totalCount} matches in ${result.sourceFile}. Raise offset to page forward, or narrow with startYear/endYear, disasterType, or minCostInUsd.`;
        ctx.enrich.truncated({
          shown,
          cap: limit,
          guidance,
        });
        notices.push(guidance);
      }
      notices.push(ARCHIVE_NOTICE);
      // truncated() writes a notice too; the final write preserves every contribution.
      ctx.enrich.notice(notices.join(' '));

      const source = {
        mode: input.summary ? ('summary' as const) : ('events' as const),
        scope,
        sourceFile: result.sourceFile,
        declaredCostUnit: result.declaredCostUnit,
        ...(result.firstYear !== undefined && {
          coveredYears: { first: result.firstYear, last: result.lastYear },
        }),
        // Only the per-event rows carry a national figure under a state scope.
        // The per-year state export publishes that state's own binned range.
        ...(input.state !== undefined && !input.summary && { costBasis: 'national' as const }),
      };

      return 'summaries' in result
        ? { ...source, summaries: result.summaries }
        : { ...source, disasters: result.disasters };
    },

    format(result) {
      const lines: string[] = [
        `**Scope:** ${result.scope} | **Mode:** ${result.mode} | **Source file:** ${result.sourceFile}`,
        result.coveredYears
          ? `**Coverage:** ${result.coveredYears.first}–${result.coveredYears.last} | **Costs below are whole US dollars,** converted from the ${result.declaredCostUnit} this export declares.`
          : `**Declared cost unit:** ${result.declaredCostUnit}`,
      ];

      if (result.costBasis) {
        lines.push(
          `**Cost basis:** ${result.costBasis} — each cost below is the whole disaster's cost across every state it reached, not a ${result.scope} share, so summing states double-counts.`,
        );
      }

      // Exactly one of the two arrays is populated, per mode.
      const records = result.disasters ?? result.summaries;
      if (records?.length === 0) {
        lines.push('', '_No records on this page._');
      }

      for (const disaster of result.disasters ?? []) {
        lines.push('', `## ${disaster.name}`);
        lines.push(
          `**Type:** ${disaster.disasterType} | **When:** ${disaster.beginDate} – ${disaster.endDate}`,
        );
        lines.push(
          `**CPI-adjusted cost:** ${usd(disaster.cpiAdjustedCostInUsd)} USD | **Unadjusted cost:** ${usd(disaster.unadjustedCostInUsd)} USD`,
        );
        lines.push(`**Deaths:** ${disaster.deaths}`);
      }

      for (const summary of result.summaries ?? []) {
        lines.push('', `## ${summary.year}`);
        for (const tally of summary.byDisasterType) {
          const parts = [
            `**${tally.disasterType}:** ${tally.eventCount} ${tally.eventCount === 1 ? 'event' : 'events'}`,
          ];
          if (tally.costInUsd !== undefined) parts.push(`${usd(tally.costInUsd)} USD`);
          if (tally.costRangeInUsd) {
            parts.push(
              `${usd(tally.costRangeInUsd.low)}–${usd(tally.costRangeInUsd.high)} USD (NCEI publishes a range, not a point estimate, at state scope)`,
            );
          }
          if (tally.confidenceBoundsInUsd) {
            const bounds = tally.confidenceBoundsInUsd;
            parts.push(
              `75% ${usd(bounds.lower75)}–${usd(bounds.upper75)}, 90% ${usd(bounds.lower90)}–${usd(bounds.upper90)}, 95% ${usd(bounds.lower95)}–${usd(bounds.upper95)}`,
            );
          }
          lines.push(parts.join(' | '));
        }
      }

      return [{ type: 'text', text: lines.join('\n') }];
    },
  },
);

/** Compose the zero-match notice, naming what the export actually holds. */
function emptyNotice(
  input: {
    startYear?: number | undefined;
    endYear?: number | undefined;
    disasterType?: string | undefined;
    state?: string | undefined;
    minCostInUsd?: number | undefined;
    summary: boolean;
  },
  result: BillionDollarSource & {
    disasterTypesInFile?: string[] | undefined;
  },
): string {
  if (result.firstYear === undefined)
    return `NCEI’s archived ${result.sourceFile} contains no event rows, so it has no year span to report.`;
  const applied: string[] = [];
  if (input.startYear !== undefined) applied.push(`startYear=${input.startYear}`);
  if (input.endYear !== undefined) applied.push(`endYear=${input.endYear}`);
  if (input.disasterType !== undefined) applied.push(`disasterType="${input.disasterType}"`);
  if (input.minCostInUsd !== undefined) applied.push(`minCostInUsd=${input.minCostInUsd}`);

  const parts = [
    `No records in ${result.sourceFile} matched${applied.length > 0 ? ` ${applied.join(', ')}` : ''}.`,
  ];

  // disasterType is an enum, so a misspelling never reaches here — an unmatched
  // class means this export holds no rows of it, and the year range is the
  // wrong thing to widen. Said first, ahead of the coverage span, so the
  // diagnosis leads. The per-year exports carry a column for every class, so
  // the field is absent in summary mode and no sentence is composed.
  const classesInFile = result.disasterTypesInFile;
  if (
    input.disasterType !== undefined &&
    classesInFile !== undefined &&
    classesInFile.length > 0 &&
    !classesInFile.includes(input.disasterType)
  ) {
    parts.push(
      `${result.sourceFile} carries no ${input.disasterType} at all — the classes it holds are ${classesInFile.join(', ')}.`,
    );
  }

  // Coverage is read from the rows, which can differ between archived scopes.
  if (input.startYear !== undefined && input.startYear > result.lastYear) {
    parts.push(
      `The export covers ${result.firstYear}–${result.lastYear}; startYear=${input.startYear} is past the end of this archived export.`,
    );
  } else if (input.endYear !== undefined && input.endYear < result.firstYear) {
    parts.push(
      `The export begins at ${result.firstYear}; endYear=${input.endYear} is earlier than anything it holds.`,
    );
  } else {
    parts.push(`The export covers ${result.firstYear}–${result.lastYear}.`);
  }

  if (input.minCostInUsd !== undefined) {
    parts.push(
      `minCostInUsd is in whole US dollars — ${input.minCostInUsd} is ${usd(input.minCostInUsd)}, so pass 1e9 for one billion rather than 1 or 1000.`,
    );
  }

  if (input.state !== undefined && input.summary) {
    parts.push(
      `A state scope reports binned cost ranges rather than point estimates, so a cost filter is compared against the top of the bin.`,
    );
  }

  return parts.join(' ');
}
