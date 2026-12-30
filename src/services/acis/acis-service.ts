/**
 * @fileoverview Keyless RCC-ACIS Web Services (`StnData`) HTTP client for daily
 * weather records — single-request calendar-date and all-time period-of-record
 * queries under a bounded retry deadline.
 * @module services/acis/acis-service
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import {
  McpError,
  notFound,
  serviceUnavailable,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';
import {
  fetchWithTimeout,
  isRecord,
  requestContextService,
  withRetry,
} from '@cyanheads/mcp-ts-core/utils';
import { explainUpstreamFailure, isHtmlPage } from '@/services/upstream-failure.js';
import {
  AcisAllTimeResponseSchema,
  AcisCalendarResponseSchema,
  buildAllTimeRequest,
  buildCalendarDateRequest,
  parseAllTimeResponse,
  parseCalendarDateResponse,
} from './records.js';
import type { DailyRecordsQuery, DailyRecordsResult } from './types.js';

export const ACIS_STN_DATA_URL = 'https://data.rcc-acis.org/StnData';

const ATTEMPT_TIMEOUT_MS = 20_000;

/**
 * Single budget across all attempts and backoffs, leaving room inside an MCP
 * client's 60 s call timeout so a hung upstream settles as classified `Timeout`.
 */
const DEADLINE_MS = 45_000;

const OPERATION = 'ACIS StnData request';

const UNKNOWN_SID_PATTERN = /^unknown\s+sid$/i;
const APPLICATION_VALIDATION_PATTERN =
  /invalid|bad\s+arg|missing|unsupported|range|date|elem|param/i;

/** Sanitize a short plain-text ACIS 400 body (`bad args: ('elem_0',)`) for the error message. */
function plainTextRejection(body: unknown): string | undefined {
  if (typeof body !== 'string' || isHtmlPage(body)) return undefined;
  const collapsed = body.replace(/\s+/g, ' ').trim();
  return collapsed ? collapsed.slice(0, 200) : undefined;
}

/** Map non-2xx transport errors, turning ACIS HTTP 400 plain-text rejections into `validation_error`. */
function explainAcisFailure(error: unknown): unknown {
  if (error instanceof McpError && error.data?.status === 400) {
    const upstreamMessage = plainTextRejection(error.data.body);
    const message = upstreamMessage
      ? `The ACIS StnData service rejected the request (HTTP 400): ${upstreamMessage}.`
      : 'The ACIS StnData service rejected the request (HTTP 400).';
    return validationError(
      message,
      {
        reason: 'validation_error',
        status: 400,
        ...(upstreamMessage !== undefined && { upstreamMessage }),
      },
      { cause: error },
    );
  }
  return explainUpstreamFailure(error, OPERATION);
}

/**
 * Parse an HTTP 200 JSON body and classify ACIS's in-band `{"error": ...}`
 * application error envelope.
 *
 * Non-JSON bodies (HTML gateway/maintenance pages or truncated text) are
 * retryable `ServiceUnavailable`. Application errors and schema-mismatched JSON
 * are deterministic answers from ACIS and fail immediately without retrying.
 */
function parseJsonEnvelope(text: string, stationId: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    const fault = isHtmlPage(text)
      ? 'an HTML page instead of JSON'
      : 'a response that is not valid JSON';
    throw serviceUnavailable(`The ACIS StnData service returned ${fault}.`, undefined, { cause });
  }

  if (!isRecord(parsed)) {
    throw serviceUnavailable(
      'The ACIS StnData service returned a JSON payload that is not an object.',
      { retryable: false },
    );
  }

  if (typeof parsed.error === 'string') {
    const upstreamError = parsed.error.trim();
    if (UNKNOWN_SID_PATTERN.test(upstreamError)) {
      throw notFound(`ACIS does not recognize station "${stationId}".`, {
        reason: 'station_not_found',
        stationId,
        upstreamError,
      });
    }
    if (APPLICATION_VALIDATION_PATTERN.test(upstreamError)) {
      throw validationError(`ACIS rejected the request: ${upstreamError}.`, {
        reason: 'validation_error',
        upstreamError,
      });
    }
    throw serviceUnavailable(`ACIS returned an error: ${upstreamError}.`, {
      retryable: false,
      upstreamError,
    });
  }

  return parsed;
}

export class AcisService {
  private readonly baseUrl: string;
  private readonly now: () => Date;

  constructor(baseUrl = ACIS_STN_DATA_URL, now: () => Date = () => new Date()) {
    this.baseUrl = baseUrl;
    this.now = now;
  }

  /** Fetch calendar-date or all-time daily weather records in one `POST /StnData` call. */
  async getDailyRecords(query: DailyRecordsQuery, ctx: Context): Promise<DailyRecordsResult> {
    if (query.month !== undefined && query.day !== undefined) {
      const calendarQuery = { ...query, month: query.month, day: query.day };
      const { range, payload } = buildCalendarDateRequest(calendarQuery, this.now());
      const envelope = await this.postStnData(payload, query.stationId, ctx);
      const parsed = AcisCalendarResponseSchema.safeParse(envelope);
      if (!parsed.success) {
        throw serviceUnavailable(
          'The ACIS StnData service returned a malformed calendar-date response.',
          { retryable: false },
          { cause: parsed.error },
        );
      }
      return parseCalendarDateResponse(parsed.data, calendarQuery, range);
    }

    const payload = buildAllTimeRequest(query);
    const envelope = await this.postStnData(payload, query.stationId, ctx);
    const parsed = AcisAllTimeResponseSchema.safeParse(envelope);
    if (!parsed.success) {
      throw serviceUnavailable(
        'The ACIS StnData service returned a malformed all-time summary response.',
        { retryable: false },
        { cause: parsed.error },
      );
    }
    return parseAllTimeResponse(parsed.data, query);
  }

  private postStnData(
    payload: Record<string, unknown>,
    stationId: string,
    ctx: Context,
  ): Promise<Record<string, unknown>> {
    const retryCtx = requestContextService.createRequestContext({
      operation: 'acis.stnData',
      parentContext: ctx,
    });
    const body = JSON.stringify(payload);

    return withRetry(
      async ({ signal, remainingMs }) => {
        ctx.log.debug('ACIS StnData request', {
          stationId,
          sdate: payload.sdate,
          edate: payload.edate,
        });
        let text: string;
        try {
          const response = await fetchWithTimeout(
            this.baseUrl,
            Math.min(ATTEMPT_TIMEOUT_MS, remainingMs),
            retryCtx,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body,
              signal,
            },
          );
          text = await response.text();
        } catch (error) {
          throw explainAcisFailure(error);
        }
        return parseJsonEnvelope(text, stationId);
      },
      {
        operation: OPERATION,
        context: retryCtx,
        baseDelayMs: 1000,
        signal: ctx.signal,
        deadlineMs: DEADLINE_MS,
      },
    );
  }
}

// --- Init/accessor pattern ---

let _service: AcisService | undefined;

export function initAcisService(): void {
  _service = new AcisService();
}

export function getAcisService(): AcisService {
  if (!_service) {
    throw new Error('AcisService not initialized — call initAcisService() in setup()');
  }
  return _service;
}
