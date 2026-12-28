/**
 * @fileoverview PBDB literal name disambiguation through the HTTP and tool boundaries.
 * @module tests/services/taxon-homonyms
 */
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getTaxonTool } from '@/mcp-server/tools/definitions/get-taxon.tool.js';
import { initPbdbService } from '@/services/pbdb/pbdb-service.js';

const snail = { oid: 'txn:9857', nam: 'Ficus', rnk: 5, noc: 793, cll: 'Gastropoda' };
const fig = {
  oid: 'txn:53873',
  nam: 'Ficus',
  rnk: '5',
  noc: 333,
  phl: 'Angiospermae',
  cll: 'NO_CLASS_SPECIFIED',
};
const fetchMock = vi.fn<typeof fetch>();
const textOf = (result: Awaited<ReturnType<typeof runToolContract>>) =>
  result.content.map((block) => ('text' in block ? block.text : '')).join('\n');

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  initPbdbService(parseConfig());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  'Plantae:Ficus',
  'Ficus,Panthera',
  'Fic_s',
  'Fic%',
  'T.rex',
  'Dinosauria^Aves',
  'Marginifera (Arenaria)',
  'Fic*',
  'Ficus\nPanthera',
])('passes %s through to the primary lookup alone', async (name) => {
  fetchMock.mockImplementation(async () => Response.json({ records: [snail] }));
  const result = await runToolContract(getTaxonTool, { name });
  expect(result.structuredContent).toMatchObject({ taxon_no: 9857, accepted_no: 9857 });
  if (['Fic_s', 'Fic%', 'T.rex'].includes(name)) {
    expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining('one match'));
    expect(textOf(result)).toContain('one match');
  } else {
    expect(result.structuredContent).not.toHaveProperty('notice');
  }
  expect(result.structuredContent).not.toHaveProperty('homonyms');
  expect(fetchMock).toHaveBeenCalledOnce();
  const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
  expect(url.pathname).toMatch(/\/taxa\/single\.json$/);
  expect(url.searchParams.get('name')).toBe(name);
});

it('keeps the primary miss and spelling recovery on both surfaces', async () => {
  fetchMock.mockImplementation(async () => Response.json({ records: [] }));
  const result = await runToolContract(getTaxonTool, { name: 'Notataxon' });
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'taxon_not_found', recovery: { hint: expect.stringContaining('spelling') } },
    },
  });
  expect(textOf(result)).toContain('spelling');
  expect(textOf(result)).toContain('taxon_not_found');
});

function mockTaxa(primary: unknown, alternatives: unknown[], warnings?: string[]) {
  fetchMock.mockImplementation(async (input) => {
    const url = new URL(String(input));
    return url.searchParams.has('match_name')
      ? Response.json({ records: alternatives, warnings })
      : Response.json({ records: [primary] });
  });
}

it('lists the fig alone, independent of parent order and duplicate spellings', async () => {
  mockTaxa(snail, [
    { oid: 'txn:114333', nam: 'Ficus (Ficus)', rnk: 4, par: 'txn:9857' },
    fig,
    snail,
    fig,
  ]);
  const result = await runToolContract(getTaxonTool, { name: 'Ficus' });
  expect(result.structuredContent).toMatchObject({
    taxon_no: 9857,
    accepted_no: 9857,
    notice: expect.stringContaining('base_id'),
    attribution: 'Data from the Paleobiology Database (paleobiodb.org), CC0 1.0.',
  });
  expect(result.structuredContent).toHaveProperty('homonyms', [
    {
      taxon_no: 53873,
      name: 'Ficus',
      rank: 'genus',
      phylum: 'Angiospermae',
      occurrence_count: 333,
    },
  ]);
  const text = textOf(result);
  for (const value of [
    '53873',
    'Angiospermae',
    '333',
    'accepted_no',
    'base_id',
    'Plantae:Ficus',
    'CC0 1.0',
  ])
    expect(text).toContain(value);
  expect(text).not.toMatch(/114333|NO_CLASS_SPECIFIED/);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const url = new URL(String(fetchMock.mock.calls[1]?.[0]));
  expect(url.pathname).toMatch(/\/taxa\/list\.json$/);
  expect(Object.fromEntries(url.searchParams)).toEqual({
    match_name: 'Ficus',
    rel: 'current',
    show: 'class,parent',
    vocab: 'com',
  });
});

it('requests current variants without replacing matched synonyms with accepted taxa', async () => {
  const primary = {
    oid: 'txn:328308',
    nam: 'Proboscidea',
    rnk: 13,
    acc: 'txn:94230',
    acn: 'Hemiptera',
    acr: 13,
  };
  const order = { oid: 'txn:43230', nam: 'Proboscidea', rnk: 13 };
  const genus = { oid: 'txn:103157', nam: 'Proboscidea', rnk: 5, noc: 0 };
  const variant = { ...order, flg: 'V', rnk: 9, acr: 13 };
  fetchMock.mockImplementation(async (input) => {
    const params = new URL(String(input)).searchParams;
    if (!params.has('match_name')) return Response.json({ records: [primary] });
    const records =
      params.get('rel') === 'current'
        ? [primary, { ...order, flg: 'B' }, genus]
        : [primary, order, variant, genus];
    return Response.json({ records });
  });
  const result = await runToolContract(getTaxonTool, { name: 'Proboscidea' });
  expect(result.structuredContent).toMatchObject({
    taxon_no: 328308,
    accepted_no: 94230,
    homonyms: [
      { taxon_no: 43230, rank: 'order' },
      { taxon_no: 103157, rank: 'genus', occurrence_count: 0 },
    ],
  });
  expect(textOf(result)).toContain('Proboscidea (taxon_no: 43230, order)');
  expect(textOf(result)).toContain('Proboscidea (taxon_no: 103157, genus, 0 occ)');
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('retains the matched subgenus and both genera, including a zero count', async () => {
  const shell = { oid: 'txn:128444', nam: 'Marginifera (Arenaria)', rnk: 4, par: 'txn:27622' };
  mockTaxa(shell, [
    { oid: 'txn:186394', nam: 'Arenaria', rnk: 'genus', phl: 'Chordata', cll: 'Aves', noc: 13 },
    shell,
    {
      oid: 'txn:493954',
      nam: 'Arenaria',
      rnk: 5,
      phl: 'NO_PHYLUM_SPECIFIED',
      cll: 'NO_CLASS_SPECIFIED',
      noc: '0',
    },
  ]);
  const result = await runToolContract(getTaxonTool, { name: 'arenaria' });
  expect(result.structuredContent).toMatchObject({
    taxon_no: 128444,
    name: 'Marginifera (Arenaria)',
    rank: 'subgenus',
  });
  expect(result.structuredContent).toHaveProperty('homonyms', [
    {
      taxon_no: 186394,
      name: 'Arenaria',
      rank: 'genus',
      phylum: 'Chordata',
      class: 'Aves',
      occurrence_count: 13,
    },
    { taxon_no: 493954, name: 'Arenaria', rank: 'genus', occurrence_count: 0 },
  ]);
  const text = textOf(result);
  for (const value of ['186394', 'Chordata', 'Aves', '493954', '0 occ'])
    expect(text).toContain(value);
  expect(text).not.toContain('_SPECIFIED');
});

it.each([
  [
    { oid: 'txn:16904', nam: 'Pecten', rnk: 5 },
    { oid: 'txn:85852', nam: 'Pecten (Pecten)', rnk: 'subgenus', par: 'txn:16904' },
  ],
  [
    { oid: 'txn:29638', nam: 'Spirifer', rnk: 5 },
    { oid: 'txn:29638', nam: 'Delthyris (Spirifer)', rnk: 4 },
  ],
  [
    { oid: 'txn:54833', nam: 'Tyrannosaurus rex', rnk: 3 },
    { oid: 'txn:54833', nam: 'Tyrannosaurus rex', rnk: 3 },
  ],
])('does not label a nested subgenus or the same ID a homonym of $nam', async (primary, other) => {
  mockTaxa(primary, [primary, other]);
  const result = await runToolContract(getTaxonTool, { name: primary.nam });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(result.structuredContent).not.toHaveProperty('homonyms');
  expect(result.structuredContent).not.toHaveProperty('notice');
  expect(textOf(result)).not.toContain('homonyms');
});

it('keeps usable matches and discloses incomplete evidence', async () => {
  mockTaxa(snail, [
    snail,
    {
      oid: 'txn:2',
      nam: 'Other (Ficus)',
      rnk: 4,
      par: 'txn:9',
      acc: 'txn:3',
      acr: 5,
      acn: 'Other',
    },
    { oid: 'txn:3', rnk: 77, nam: 'Ficus' },
  ]);
  const result = await runToolContract(getTaxonTool, { name: 'Ficus' });
  expect(result.structuredContent).toHaveProperty('homonyms', [
    { taxon_no: 2, name: 'Other (Ficus)', rank: 'subgenus' },
  ]);
  expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining('incomplete'));
  expect(textOf(result)).toContain('incomplete');
});

it.each([503, 429, 200])(
  'keeps the primary on a failed or empty check (%i) without retry',
  async (status) => {
    fetchMock.mockImplementation(async (input) =>
      new URL(String(input)).searchParams.has('match_name')
        ? Response.json({ records: [] }, { status })
        : Response.json({ records: [snail] }),
    );
    const result = await runToolContract(getTaxonTool, { name: 'Ficus' });
    expect(result.structuredContent).toMatchObject({
      taxon_no: 9857,
      notice: expect.stringContaining('incomplete'),
    });
    expect(result.structuredContent).not.toHaveProperty('homonyms');
    expect(textOf(result)).toContain('incomplete');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  },
);

it('discloses a PBDB warning even with usable rows', async () => {
  mockTaxa(snail, [snail, fig], ['Partial match']);
  const result = await runToolContract(getTaxonTool, { name: 'Ficus' });
  expect(result.structuredContent).toMatchObject({
    homonyms: [{ taxon_no: 53873 }],
    notice: expect.stringContaining('incomplete'),
  });
  expect(textOf(result)).toContain('incomplete');
});

it.each(['miss', 'timeout', 'cancel'])('stops an in-flight name check on %s', async (reason) => {
  vi.useFakeTimers();
  const caller = new AbortController();
  const stopped = vi.fn();
  const started = Promise.withResolvers<void>();
  fetchMock.mockImplementation(async (input, init) => {
    if (!new URL(String(input)).searchParams.has('match_name')) {
      // The main request cannot finish until the check has actually started.
      await started.promise;
      return Response.json({ records: reason === 'miss' ? [] : [snail] });
    }
    started.resolve();
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => {
        stopped();
        reject(init.signal?.reason);
      });
    });
  });
  const pending = runToolContract(
    getTaxonTool,
    { name: 'Ficus' },
    { context: { signal: caller.signal } },
  );
  await vi.advanceTimersByTimeAsync(0);
  if (reason === 'cancel') caller.abort();
  if (reason === 'timeout') {
    await vi.advanceTimersByTimeAsync(1499);
    expect(stopped).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
  }
  const result = await pending;
  expect(stopped).toHaveBeenCalledOnce();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  if (reason === 'timeout') {
    expect(result.structuredContent).toMatchObject({
      taxon_no: 9857,
      notice: expect.stringContaining('incomplete'),
    });
    expect(textOf(result)).toContain('incomplete');
  } else if (reason === 'cancel') {
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled },
    });
    expect(textOf(result)).toMatch(/cancel/i);
  } else {
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'taxon_not_found' } },
    });
    expect(textOf(result)).toContain('taxon_not_found');
  }
});

it('shares one deadline across primary retries and the child lookup', async () => {
  vi.useFakeTimers();
  let attempts = 0;
  fetchMock.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.searchParams.has('match_name')) return Response.json({ records: [snail] });
    if (url.pathname.endsWith('/single.json') && ++attempts > 1)
      return Response.json({ records: [snail] });
    return new Promise<Response>((_, reject) =>
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
    );
  });
  const pending = runToolContract(getTaxonTool, { name: 'Ficus', show_children: true });
  await vi.advanceTimersByTimeAsync(55_000);
  const result = await pending;
  expect(attempts).toBe(2);
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(result.structuredContent).toMatchObject({ error: { code: JsonRpcErrorCode.Timeout } });
  expect(textOf(result)).toContain('deadline');
});
