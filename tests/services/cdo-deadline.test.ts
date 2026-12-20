/**
 * @fileoverview CDO retry and pagination deadlines through the real service and tool boundary.
 * @module tests/services/cdo-deadline.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noaaClimateFindLocations } from '@/mcp-server/tools/definitions/noaa-climate-find-locations.tool.js';
import { noaaClimateFindStations } from '@/mcp-server/tools/definitions/noaa-climate-find-stations.tool.js';
import { CdoService, initCdoService } from '@/services/cdo/cdo-service.js';
import { contractFailure } from '../helpers/contract-failure.js';

vi.mock('@/config/server-config.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/server-config.js')>()),
  getServerConfig: () => ({ token: 'test-token' }),
}));

const outageHint = 'Wait a moment and retry; NOAA CDO may be temporarily unavailable.';
const deadlineMs = 45_000;

function abortWhenSignalled(signal: AbortSignal | null | undefined): Promise<never> {
  return new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

describe('CDO operation deadlines', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    initCdoService();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('keeps upstream timeout status and sends the outage hint without an outage reason', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('gateway timeout', {
          status: 504,
          headers: { 'Retry-After': '60' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const failure = await contractFailure(noaaClimateFindStations, { limit: 5 });

    expect(failure.code).toBe(JsonRpcErrorCode.Timeout);
    expect(failure.message).toBe('NOAA CDO returned HTTP 504 for /stations.');
    expect(failure.data).toMatchObject({
      status: 504,
      retryAfter: '60',
      recovery: { hint: outageHint },
    });
    expect(failure.data).not.toHaveProperty('reason');
    expect(failure.text).toContain(outageHint);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('still returns an empty first page on both surfaces without issuing a count probe', async () => {
    const fetchMock = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', fetchMock);

    const result = await runToolContract(noaaClimateFindStations, { limit: 5 });

    expect(result.structuredContent).toMatchObject({ results: [], totalCount: 0 });
    expect(result.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: expect.stringContaining('No stations') }),
      ]),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stops a stalled response body after one budget and sends the hint on both surfaces', async () => {
    const aborted = vi.fn();
    const fetchMock = vi.fn(
      async (_url: unknown, init: RequestInit) =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"results":'));
              init.signal?.addEventListener(
                'abort',
                () => {
                  aborted();
                  controller.error(init.signal?.reason);
                },
                { once: true },
              );
            },
          }),
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const settled = vi.fn();
    const failurePromise = contractFailure(noaaClimateFindStations, {
      locationId: 'FIPS:53033',
      limit: 5,
    }).then(settled);

    await vi.advanceTimersByTimeAsync(deadlineMs - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledOnce();
    const [failure] = settled.mock.calls[0]!;
    expect(failure).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      message: expect.stringContaining('NOAA CDO /stations timed out'),
      data: { retryAttempts: 3, recovery: { hint: outageHint } },
      text: expect.stringContaining(outageHint),
    });
    expect(failure.data).not.toHaveProperty('reason');
    expect(aborted).toHaveBeenCalledTimes(3);
    await failurePromise;
  });

  it.each([
    { offset: 999, nameContains: undefined, first: {} },
    {
      offset: 0,
      nameContains: 'Washington',
      first: {
        metadata: { resultset: { count: 1001 } },
        results: [{ id: 'FIPS:53', name: 'Washington' }],
      },
    },
  ])(
    'shares the deadline with a later location page (offset=$offset, nameContains=$nameContains)',
    async ({ offset, nameContains, first }) => {
      const fetchMock = vi.fn(
        async (_url: unknown, init: RequestInit): Promise<Response> =>
          abortWhenSignalled(init.signal),
      );
      fetchMock
        .mockImplementationOnce(
          async () =>
            new Response('outage', {
              status: 503,
              headers: { 'Retry-After': '28' },
            }),
        )
        .mockImplementationOnce(async () => {
          await new Promise<void>((resolve) => setTimeout(resolve, 12_000));
          return Response.json(first);
        });
      vi.stubGlobal('fetch', fetchMock);
      const settled = vi.fn();
      const failurePromise = contractFailure(noaaClimateFindLocations, {
        locationCategoryId: 'ST',
        offset,
        ...(nameContains ? { nameContains } : {}),
      }).then(settled);

      await vi.advanceTimersByTimeAsync(deadlineMs);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      const urls = fetchMock.mock.calls.map(([url]) => new URL(String(url)));
      expect(urls.map((url) => url.searchParams.get('offset'))).toEqual([
        String(offset + 1),
        String(offset + 1),
        nameContains ? '2' : '1',
      ]);
      expect(settled).toHaveBeenCalledWith(
        expect.objectContaining({
          code: JsonRpcErrorCode.Timeout,
          message: expect.stringContaining('NOAA CDO /locations timed out'),
          data: expect.objectContaining({ recovery: { hint: outageHint } }),
          text: expect.stringContaining(outageHint),
        }),
      );
      await failurePromise;
    },
  );

  it('preserves an upstream Retry-After that exceeds the budget left for a continuation', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response('outage', { status: 503, headers: { 'Retry-After': '28' } }),
      )
      .mockResolvedValueOnce(
        Response.json({
          metadata: { resultset: { count: 1001 } },
          results: [{ id: 'FIPS:53', name: 'Washington' }],
        }),
      )
      .mockResolvedValueOnce(
        new Response('throttled', { status: 429, headers: { 'Retry-After': '20' } }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const settled = vi.fn();
    const failurePromise = contractFailure(noaaClimateFindLocations, {
      locationCategoryId: 'ST',
      nameContains: 'Washington',
    }).then(settled);

    await vi.advanceTimersByTimeAsync(28_000);
    expect(settled).toHaveBeenCalledWith(
      expect.objectContaining({
        code: JsonRpcErrorCode.RateLimited,
        data: expect.objectContaining({ reason: 'rate_limited' }),
        text: expect.stringContaining('Space the calls out'),
      }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await failurePromise;
  });

  it('keeps the Retry-After and status available to the tool handler', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response('outage', { status: 503, headers: { 'Retry-After': '28' } }),
      )
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(
        new Response('throttled', { status: 429, headers: { 'Retry-After': '20' } }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const service = new CdoService();
    const ctx = createMockContext();
    const initialPage = service.findStations({ offset: 999 }, ctx);
    await vi.advanceTimersByTimeAsync(28_000);
    expect(await initialPage).toEqual({});
    await expect(
      service.findStations({ offset: 0, limit: 1, includemetadata: true }, ctx),
    ).rejects.toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: { retryAfter: '20', status: 429 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('keeps caller cancellation ahead of the deadline and stops retries', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) =>
      abortWhenSignalled(init.signal),
    );
    vi.stubGlobal('fetch', fetchMock);
    const service = new CdoService();
    const pending = service.findStations({}, createMockContext({ signal: controller.signal }));
    const cancelled = expect(pending).rejects.toMatchObject({
      code: JsonRpcErrorCode.RequestCancelled,
    });

    controller.abort();
    await cancelled;
    await vi.advanceTimersByTimeAsync(deadlineMs);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
