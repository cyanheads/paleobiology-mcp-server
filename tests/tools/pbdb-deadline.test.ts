/**
 * @fileoverview Real PBDB retry and recovery paths with a stalled transport.
 * @module tests/tools/pbdb-deadline
 */
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { occurrenceResource } from '@/mcp-server/resources/definitions/occurrence.resource.js';
import { referenceResource } from '@/mcp-server/resources/definitions/reference.resource.js';
import { taxonResource } from '@/mcp-server/resources/definitions/taxon.resource.js';
import { getDiversityTool } from '@/mcp-server/tools/definitions/get-diversity.tool.js';
import { getReferencesTool } from '@/mcp-server/tools/definitions/get-references.tool.js';
import { getTaxonTool } from '@/mcp-server/tools/definitions/get-taxon.tool.js';
import { listIntervalsTool } from '@/mcp-server/tools/definitions/list-intervals.tool.js';
import { searchCollectionsTool } from '@/mcp-server/tools/definitions/search-collections.tool.js';
import { initIntervalIndex } from '@/services/intervals/interval-index.js';
import { initPbdbService } from '@/services/pbdb/pbdb-service.js';
import { expectMcpError } from '../helpers/expect-error.js';

const transport = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', transport);
  initPbdbService(parseConfig());
  initIntervalIndex();
});
afterEach(() => {
  transport.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('leaves bundled intervals offline and retries a transient failure during a lookup', async () => {
  const intervals = await runToolContract(listIntervalsTool, { name: 'Jurassic' });
  expect(intervals.structuredContent).toMatchObject({ source: 'bundled_ics' });
  expect(transport).not.toHaveBeenCalled();
  transport
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({ records: [{ reference_no: '4218', formatted: 'A fossil record' }] }),
    );
  const pending = runToolContract(getReferencesTool, { reference_nos: [4218] });
  await vi.runAllTimersAsync();
  const result = await pending;
  expect(transport).toHaveBeenCalledTimes(2);
  expect(result.structuredContent).toMatchObject({ references: [{ reference_no: 4218 }] });
  expect(JSON.stringify(result.content)).toContain('4218');
});

it('honors cancellation during retry backoff', async () => {
  const caller = new AbortController();
  transport.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const pending = runToolContract(
    getReferencesTool,
    { reference_nos: [4218] },
    { context: { signal: caller.signal } },
  );
  await vi.advanceTimersByTimeAsync(0);
  caller.abort();
  const result = await pending;
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled },
  });
  expect(JSON.stringify(result)).not.toContain('time_limit_exceeded');
  expect(transport).toHaveBeenCalledOnce();
});

it('uses a short Retry-After as seconds within the shared deadline', async () => {
  transport
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '4' } }))
    .mockResolvedValueOnce(Response.json({ records: [] }));
  const pending = runToolContract(getReferencesTool, { reference_nos: [4218] });
  await vi.advanceTimersByTimeAsync(3999);
  expect(transport).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(transport).toHaveBeenCalledTimes(2);
  expect((await pending).structuredContent).toMatchObject({ not_found: [4218] });
});

it('keeps a rate limit whose requested wait exceeds the retry window', async () => {
  transport.mockImplementation(
    async () => new Response(null, { status: 429, headers: { 'Retry-After': '90' } }),
  );
  const pending = runToolContract(getReferencesTool, { reference_nos: [4218] });
  await vi.runAllTimersAsync();
  const result = await pending;
  expect(transport).toHaveBeenCalledOnce();
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RateLimited, data: { retryAfter: 90 } },
  });
  expect(JSON.stringify(result.content)).toContain('90');
});

it('does not dispatch a child query once the primary lookup spent the budget', async () => {
  transport.mockImplementationOnce(async () => {
    vi.setSystemTime(Date.now() + 55_000);
    return Response.json({ records: [{ oid: 'txn:9857', nam: 'Ficus', rnk: 5 }] });
  });
  const pending = runToolContract(getTaxonTool, { taxon_no: 9857, show_children: true });
  await vi.runAllTimersAsync();
  const result = await pending;
  expect(transport).toHaveBeenCalledOnce();
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'time_limit_exceeded', retryable: true } },
  });
});

/** Keep the body pending after a successful header until the actual fetch signal fires. */
function stallBody() {
  transport.mockImplementation(async (_, init) => {
    const signal = init?.signal;
    if (!signal) throw new Error('Missing fetch signal');
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"records":['));
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        },
      }),
    );
  });
}

const clade = { base_name: 'Dinosauria' };
it('keeps a cancelled body read distinct from an upstream timeout', async () => {
  stallBody();
  const caller = new AbortController();
  const pending = runToolContract(searchCollectionsTool, clade, {
    context: { signal: caller.signal },
  });
  await vi.advanceTimersByTimeAsync(0);
  caller.abort();
  const result = await pending;
  expect(transport).toHaveBeenCalledOnce();
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled },
  });
  expect(JSON.stringify(result.content)).not.toContain('time_limit_exceeded');
});

it.each([
  ['collections', () => runToolContract(searchCollectionsTool, clade), false],
  ['diversity', () => runToolContract(getDiversityTool, clade), false],
  ['references', () => runToolContract(getReferencesTool, { reference_nos: [4218] }), true],
  ['taxon', () => runToolContract(getTaxonTool, { taxon_no: 54833 }), true],
] as const)(
  'bounds %s body reads and retries with actionable recovery',
  async (_, run, retryable) => {
    stallBody();
    const pending = run();
    await vi.advanceTimersByTimeAsync(54_999);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport.mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(transport.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    const result = await pending;
    const hint = retryable ? /retry.*later/i : /narrow/i;
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.Timeout,
        data: {
          reason: 'time_limit_exceeded',
          retryable,
          recovery: { hint: expect.stringMatching(hint) },
        },
      },
    });
    expect(JSON.stringify(result.content)).toMatch(hint);
    expect(JSON.stringify(result.content)).toContain('time_limit_exceeded');
  },
);

it('bounds both live interval reads and retains the unavailable reason', async () => {
  stallBody();
  const pending = runToolContract(listIntervalsTool, { name: 'Lancian' });
  await vi.advanceTimersByTimeAsync(55_000);
  expect(transport).toHaveBeenCalledTimes(4);
  for (const [, init] of transport.mock.calls) expect(init?.signal?.aborted).toBe(true);
  const result = await pending;
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'interval_lookup_unavailable', retryable: true } },
  });
  expect(JSON.stringify(result.content)).toContain('offline');
});

it.each([
  [
    'occurrence',
    occurrenceResource,
    () =>
      occurrenceResource.handler(
        { occurrence_no: '139292' },
        createMockContext({ errors: occurrenceResource.errors }),
      ),
  ],
  [
    'reference',
    referenceResource,
    () =>
      referenceResource.handler(
        { reference_no: '4218' },
        createMockContext({ errors: referenceResource.errors }),
      ),
  ],
  [
    'taxon',
    taxonResource,
    () =>
      taxonResource.handler(
        { taxon_no: '54833' },
        createMockContext({ errors: taxonResource.errors }),
      ),
  ],
] as const)('bounds the %s resource and declares retry guidance', async (_, resource, read) => {
  stallBody();
  const pending = expectMcpError(read);
  await vi.advanceTimersByTimeAsync(55_000);
  expect(transport).toHaveBeenCalledTimes(2);
  expect(transport.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(await pending).toMatchObject({
    code: JsonRpcErrorCode.Timeout,
    data: { reason: 'time_limit_exceeded' },
  });
  expect(resource.errors).toContainEqual(
    expect.objectContaining({
      reason: 'time_limit_exceeded',
      retryable: true,
      recovery: expect.stringMatching(/retry.*later/i),
    }),
  );
});
