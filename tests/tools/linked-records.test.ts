/**
 * @fileoverview Locality and publication selectors through the PBDB HTTP boundary.
 * @module tests/tools/linked-records
 */
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getDiversityTool } from '@/mcp-server/tools/definitions/get-diversity.tool.js';
import { searchCollectionsTool } from '@/mcp-server/tools/definitions/search-collections.tool.js';
import { searchOccurrencesTool } from '@/mcp-server/tools/definitions/search-occurrences.tool.js';
import { setCanvas } from '@/services/canvas-accessor.js';
import { initIntervalIndex } from '@/services/intervals/interval-index.js';
import { initPbdbService } from '@/services/pbdb/pbdb-service.js';

const http = vi.fn<typeof fetch>();
const params = (i: number) => new URL(String(http.mock.calls[i]![0])).searchParams;
const reply = (records: unknown[], records_found = records.length) =>
  Response.json({ records, records_found });

beforeEach(() => {
  http.mockReset().mockImplementation(async () => reply([]));
  vi.stubGlobal('fetch', http);
  initIntervalIndex();
  initPbdbService(parseConfig());
});
afterEach(() => {
  vi.unstubAllGlobals();
  setCanvas(undefined);
});

for (const search of [searchCollectionsTool, searchOccurrencesTool]) {
  it.each([{ collection_name: '  S_lnhof%,  ' }, { reference_no: 4218 }])(
    `${search.name} accepts %o alone and reports a genuine miss`,
    async (input) => {
      const result = await runToolContract(search, input);
      const [key, value, query] =
        'reference_no' in input
          ? (['reference_no', '4218', 'ref_id'] as const)
          : (['collection_name', 'S_lnhof%,', 'coll_match'] as const);
      expect(result.structuredContent).toMatchObject({
        totalCount: 0,
        notice: expect.stringContaining(`${key}=${value}`),
      });
      expect(JSON.stringify(result.content)).toContain(`${key}=${value}`);
      expect(params(0).getAll(query)).toEqual([value]);
    },
  );

  it(`${search.name} treats a blank locality as absent and names both selectors in recovery`, async () => {
    const result = await runToolContract(search, { collection_name: '   ' });
    for (const field of ['collection_name', 'reference_no']) {
      expect(result.structuredContent).toMatchObject({
        error: {
          data: { reason: 'missing_filter', recovery: { hint: expect.stringContaining(field) } },
        },
      });
      expect(JSON.stringify(result.content)).toContain(field);
    }
    expect(http).not.toHaveBeenCalled();
  });

  it(`${search.name} accepts one reference ID rather than an array`, () => {
    expect(search.input.safeParse({ reference_no: [4218] }).success).toBe(false);
    expect(search.input.safeParse({ reference_no: Number.MAX_SAFE_INTEGER }).success).toBe(true);
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    `${search.name} rejects invalid publication %#`,
    async (reference_no) => {
      const result = await runToolContract(search, { reference_no });
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'invalid_arguments' } },
      });
      expect(JSON.stringify(result.content)).toContain('reference_no');
      expect(http).not.toHaveBeenCalled();
    },
  );
}

it('renders primary and alternate names as literal text', async () => {
  http.mockResolvedValueOnce(
    reply([
      { collection_no: '11917', collection_name: 'Site [A](x)', collection_aka: 'North *branch*' },
    ]),
  );
  const page = await runToolContract(searchCollectionsTool, { collection_name: 'Site' });
  expect(page.structuredContent).toMatchObject({
    collections: [{ collection_name: 'Site [A](x)', collection_aka: 'North *branch*' }],
  });
  const text = page.content.map((block) => ('text' in block ? block.text : '')).join('\n');
  expect(text).toContain('Site \\[A\\](x)');
  expect(text).toContain('North \\*branch\\*');
});

it('retains filters and continuation on a paged ID batch even when an alias has no primary name', async () => {
  const collection_no = [11917, ...Array.from({ length: 1000 }, (_, i) => i + 1)];
  const input = { collection_no, collection_name: 'East of Huxley', reference_no: 4205, limit: 1 };
  http
    .mockResolvedValueOnce(
      reply(
        [{ collection_no: '11917', collection_aka: 'East of Huxley', reference_no: '4205' }],
        2,
      ),
    )
    .mockResolvedValueOnce(reply([{ collection_no: '1', collection_name: 'East of Huxley' }], 2))
    .mockResolvedValueOnce(reply([], 2));
  for (const offset of [0, 1, 2]) {
    const page = await runToolContract(searchCollectionsTool, { ...input, offset });
    expect(page.structuredContent).toHaveProperty('remaining_collection_nos', [1000]);
    expect(JSON.stringify(page.content)).toContain('1000');
    expect(params(offset).get('coll_id')).toBe(collection_no.slice(0, 1000).join(','));
    expect(params(offset).get('coll_match')).toBe('East of Huxley');
    expect(params(offset).get('ref_id')).toBe('4205');
    expect(params(offset).get('offset')).toBe(String(offset));
    expect(JSON.stringify(page.content)).not.toContain('Unknown collection');
    if (!offset) {
      expect(page.structuredContent).toMatchObject({
        collections: [{ collection_aka: 'East of Huxley', reference_no: 4205 }],
        truncated: true,
        cap: 1,
      });
      expect(JSON.stringify(page.content)).toContain('East of Huxley');
      expect(JSON.stringify(page.content)).toContain('### collection #11917');
    }
    if (offset === 2) expect(JSON.stringify(page.content)).toContain('past the end');
  }
});

it.each([
  ['latest', 'latest', 4218],
  ['original', 'orig', 4205],
] as const)(
  'uses the %s identification reference and locality on the page and staged set',
  async (identification, idtype, reference_no) => {
    const row = {
      occurrence_no: '139292',
      collection_no: '11917',
      reference_no: String(reference_no),
    };
    const registerTable = vi.fn().mockResolvedValue({ rowCount: 2 });
    setCanvas({ acquire: async () => ({ canvasId: 'locality01', registerTable }) } as never);
    http
      .mockResolvedValueOnce(reply([row], 2))
      .mockResolvedValueOnce(reply([row, { ...row, occurrence_no: '139293' }]));
    const page = await runToolContract(searchOccurrencesTool, {
      identification,
      reference_no,
      collection_no: 11917,
      collection_name: 'East of Huxley',
      limit: 1,
    });
    expect(page.structuredContent).toMatchObject({
      spilled: true,
      occurrences: [{ reference_no }],
    });
    expect(JSON.stringify(page.content)).toContain(String(reference_no));
    for (const i of [0, 1]) {
      expect(params(i).get('coll_id')).toBe('11917');
      expect(params(i).get('coll_match')).toBe('East of Huxley');
      expect(params(i).get('ref_id')).toBe(String(reference_no));
      expect(params(i).get('idtype')).toBe(idtype);
    }
  },
);

it('narrows diversity by one locality pattern while keeping the clade mandatory and references search-only', async () => {
  const input = { collection_name: ' Solnhofen, ' };
  const missing = await runToolContract(getDiversityTool, input);
  expect(missing.structuredContent).toMatchObject({
    error: { data: { reason: 'missing_filter' } },
  });
  expect(getDiversityTool.input.safeParse({ base_id: 54833, reference_no: 4218 }).success).toBe(
    false,
  );
  expect(http).not.toHaveBeenCalled();
  const empty = await runToolContract(getDiversityTool, { ...input, base_id: 54833 });
  expect(params(0).get('coll_match')).toBe('Solnhofen,');
  expect(params(0).get('base_id')).toBe('txn:54833');
  expect(empty.structuredContent).toMatchObject({
    bins: [],
    notice: expect.stringContaining('collection_name=Solnhofen,'),
  });
  expect(JSON.stringify(empty.content)).toContain('collection_name=Solnhofen,');
});
