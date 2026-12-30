/**
 * @fileoverview Keyless NCEI Access Data Service requests and row validation.
 * @module services/access-data
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { fetchWithTimeout, requestContextService, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { explainUpstreamFailure, isHtmlPage } from '@/services/upstream-failure.js';

export const ACCESS_DATA_URL = 'https://www.ncei.noaa.gov/access/services/data/v1';

const ATTEMPT_TIMEOUT_MS = 20_000;

/**
 * One budget for the whole call: every attempt, every backoff. An MCP SDK
 * client gives up on a request at 60 s, so a hung upstream has to settle as
 * this server's classified `Timeout` before then rather than as a transport
 * timeout the caller cannot read.
 */
const DEADLINE_MS = 45_000;

/** Rows are flat objects of strings — every value, flag, and year count left-padded. */
const RowsSchema = z.array(z.record(z.string(), z.string()));

/** The JSON body NCEI sends with a 400: one entry per rejected parameter. */
const RejectionSchema = z.object({ errors: z.array(z.object({ message: z.string() })).min(1) });

/**
 * The service's own explanation of a 400, read from the body `fetchWithTimeout`
 * captured server-side.
 *
 * That capture never reaches a client envelope, so the messages are carried in
 * the error message instead — "A start date is required.", "Unsupported
 * dataset." — which is the one part a caller can act on.
 */
function rejectionMessages(body: unknown): string | undefined {
  if (typeof body !== 'string') return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    // A body clipped at the capture budget, or not JSON at all: no message to read.
    return;
  }
  const result = RejectionSchema.safeParse(parsed);
  return result.success ? result.data.errors.map((entry) => entry.message).join(' ') : undefined;
}

function explainAccessFailure(error: unknown, operation: string): unknown {
  if (error instanceof McpError && error.data?.status === 400) {
    const messages = rejectionMessages(error.data.body);
    if (messages) {
      return new McpError(
        error.code,
        `The NCEI Access Data Service rejected the request (HTTP 400): ${messages}`,
        { ...error.data, upstreamMessage: messages },
        { cause: error },
      );
    }
  }
  return explainUpstreamFailure(error, operation);
}

/**
 * Parse the 200 body: a JSON array of rows, or a service that is not serving data.
 *
 * A body that is not JSON at all — a gateway or maintenance page — is retried.
 * JSON in the wrong shape is the service's own answer and would come back the
 * same, so it fails on the first attempt. When `allowEmptyBody` is opted in
 * (LCDv2 hourly observations), an empty or whitespace-only HTTP 200 body means
 * no matching rows and returns `[]`.
 */
function parseRows(text: string, allowEmptyBody = false): Record<string, string>[] {
  if (allowEmptyBody && text.trim().length === 0) return [];
  const fault = isHtmlPage(text)
    ? 'an HTML page instead of JSON'
    : 'a response that is not a JSON array of rows';
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw serviceUnavailable(`The NCEI Access Data Service returned ${fault}.`, undefined, {
      cause,
    });
  }
  const rows = RowsSchema.safeParse(parsed);
  if (!rows.success) {
    throw serviceUnavailable(
      `The NCEI Access Data Service returned ${fault}.`,
      { retryable: false },
      { cause: rows.error },
    );
  }
  return rows.data;
}

export type AccessDataProduct = 'normals' | 'daily-summaries' | 'hourly-observations';

export interface FetchAccessRowsOptions {
  /** Treat a 0-byte or whitespace-only HTTP 200 body as `[]` (opt-in for LCDv2 only). */
  allowEmptyBody?: boolean;
}

/** Fetch flat string rows under a single retry deadline, including body reads. */
export function fetchAccessRows(
  url: string,
  product: AccessDataProduct,
  ctx: Context,
  options?: FetchAccessRowsOptions,
) {
  const allowEmptyBody = options?.allowEmptyBody ?? false;
  const operation = `NCEI Access Data Service ${product} request`;
  const retryCtx = requestContextService.createRequestContext({
    operation: `${product}.get`,
    parentContext: ctx,
  });

  return withRetry(
    async ({ signal, remainingMs }) => {
      ctx.log.debug(`NCEI ${product} request`, { url });
      let text: string;
      try {
        const response = await fetchWithTimeout(
          url,
          Math.min(ATTEMPT_TIMEOUT_MS, remainingMs),
          retryCtx,
          { signal },
        );
        text = await response.text();
      } catch (error) {
        throw explainAccessFailure(error, operation);
      }
      return parseRows(text, allowEmptyBody);
    },
    {
      operation,
      context: retryCtx,
      baseDelayMs: 1000,
      signal: ctx.signal,
      deadlineMs: DEADLINE_MS,
    },
  );
}
