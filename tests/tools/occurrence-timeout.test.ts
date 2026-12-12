/**
 * @fileoverview Occurrence acquisition through the real PBDB fetch, status mapper and retry loop.
 * @module tests/tools/occurrence-timeout
 */
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { searchOccurrencesTool } from '@/mcp-server/tools/definitions/search-occurrences.tool.js';
import { initPbdbService } from '@/services/pbdb/pbdb-service.js';

const drop = vi.fn();
const registerTable = vi.fn();
const acquire = vi.fn();
vi.mock('@/services/canvas-accessor.js', () => ({ getCanvas: () => ({ acquire, drop }) }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('PBDB_TIMEOUT_MS', '100');
  initPbdbService(parseConfig());
  vi.clearAllMocks();
  drop.mockResolvedValue(true);
  acquire.mockImplementation(async (id?: string) => ({
    isNew: id === undefined,
    canvasId: id ?? 'canvas0001',
    registerTable,
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const input = { base_name: 'Ficus', limit: 1, interval: 'Miocene', min_ma: 0 };

async function failFetch(
  phase: 'page' | 'set',
  failure: 429 | 503 | 'cancel' | 'request' | 'deadline' | 'backoff',
  canvas_id?: string,
) {
  const caller = new AbortController();
  const deadline = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const timers = vi
    .spyOn(AbortSignal, 'timeout')
    .mockImplementation((ms) => (ms === 55_000 ? deadline.signal : timeout(ms)));
  const expire = () => deadline.abort(new DOMException('Deadline', 'TimeoutError'));
  const fail = vi.fn(async (signal: AbortSignal) => {
    if (typeof failure === 'number') return new Response(null, { status: failure });
    if (failure === 'cancel' || failure === 'backoff') {
      // Fire after the 503 has settled and before the first delayed retry.
      setTimeout(failure === 'cancel' ? () => caller.abort() : expire, 1);
      return new Response(null, { status: 503 });
    }
    if (failure === 'deadline') queueMicrotask(expire);
    return new Promise<Response>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
  });
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    const stage = new URL(url).searchParams.get('limit') === '50000';
    if (!init.signal) throw new Error('Missing PBDB request signal');
    if (stage === (phase === 'set')) return fail(init.signal);
    return Response.json({
      records_found: 2,
      records: [{ occurrence_no: '123' }],
      warnings: ['upstream warning'],
    });
  });
  const pending = runToolContract(
    searchOccurrencesTool,
    { ...input, canvas_id },
    { context: { signal: caller.signal } },
  );
  await vi.runAllTimersAsync();
  const result = await pending;
  expect(timers).toHaveBeenCalledWith(55_000);
  if (failure === 'request' || typeof failure === 'number')
    expect(fail.mock.calls.length).toBeGreaterThan(1);
  else expect(fail).toHaveBeenCalledOnce();
  expect(registerTable).not.toHaveBeenCalled();
  expect(drop).toHaveBeenCalledTimes(phase === 'set' && canvas_id === undefined ? 1 : 0);
  return result;
}

it.each([429, 503] as const)(
  'keeps retry guidance for HTTP %i during set acquisition',
  async (status) => {
    const result = await failFetch('set', status);
    expect(result.structuredContent).toMatchObject({
      spilled: false,
      totalCount: 2,
      occurrences: [{ occurrence_no: 123 }],
      notice: expect.stringContaining('Retry this first page'),
    });
    expect(JSON.stringify(result.content)).toContain('Retry this first page');
  },
);

it.each(['page', 'set'] as const)(
  'honors caller cancellation during %s retry backoff',
  async (phase) => {
    const result = await failFetch(phase, 'cancel');
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled },
    });
    expect(JSON.stringify(result)).not.toContain('time_limit_exceeded');
  },
);

const hint = 'Narrow the search by interval, region or a lower-rank clade.';

it('leaves the held table intact without returning its handle on timeout', async () => {
  const result = await failFetch('set', 'deadline', 'heldCanvas');
  expect(acquire).toHaveBeenCalledWith('heldCanvas', expect.anything());
  expect(result.structuredContent).toMatchObject({
    spilled: false,
    notice: expect.stringContaining(hint),
  });
  expect(JSON.stringify(result)).not.toContain('heldCanvas');
});

it.each(['request', 'deadline', 'backoff'] as const)(
  'gives typed recovery on a page %s timeout',
  async (failure) => {
    const result = await failFetch('page', failure);
    expect(acquire).not.toHaveBeenCalled();
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.Timeout,
        data: { reason: 'time_limit_exceeded', recovery: { hint }, retryable: false },
      },
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain('time_limit_exceeded');
    expect(text).toContain(hint);
    expect(text).not.toMatch(/retry (?:this|the|after|later)/i);
  },
);

it.each(['request', 'deadline', 'backoff'] as const)(
  'keeps the page on a set %s timeout',
  async (failure) => {
    const result = await failFetch('set', failure);
    expect(result.structuredContent).toMatchObject({
      spilled: false,
      totalCount: 2,
      row_count: 1,
      occurrences: [{ occurrence_no: 123 }],
    });
    expect(result.structuredContent).not.toHaveProperty('canvas_id');
    expect(result.structuredContent).not.toHaveProperty('table_name');
    expect(JSON.stringify(result.content)).toContain('**occurrence_no:** 123');
    for (const surface of [
      JSON.stringify(result.structuredContent),
      JSON.stringify(result.content),
    ]) {
      expect(surface).toContain('timed out');
      expect(surface).toContain(hint);
      expect(surface).toContain('Advance offset to 1');
      expect(surface).toContain('upstream warning');
      expect(surface).toContain('interval takes precedence over min_ma=0.');
      expect(surface).not.toMatch(/retry|temporarily unavailable|canvas0001/i);
    }
  },
);
