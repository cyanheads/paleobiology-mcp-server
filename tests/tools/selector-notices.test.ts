/**
 * @fileoverview PBDB selector notices and request parity through the tool contract.
 * @module tests/tools/selector-notices
 */
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import {
  createMockContext,
  createMockLogger,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CountryFilterSchema, resolveCountry } from '@/mcp-server/tools/country-filter.js';
import { getDiversityTool } from '@/mcp-server/tools/definitions/get-diversity.tool.js';
import { getTaxonTool } from '@/mcp-server/tools/definitions/get-taxon.tool.js';
import { listIntervalsTool } from '@/mcp-server/tools/definitions/list-intervals.tool.js';
import { searchCollectionsTool } from '@/mcp-server/tools/definitions/search-collections.tool.js';
import { searchOccurrencesTool } from '@/mcp-server/tools/definitions/search-occurrences.tool.js';
import { setCanvas } from '@/services/canvas-accessor.js';
import { initIntervalIndex } from '@/services/intervals/interval-index.js';
import { initPbdbService } from '@/services/pbdb/pbdb-service.js';

const { fetchWithTimeout, addOcean } = vi.hoisted(() => ({
  fetchWithTimeout: vi.fn(),
  addOcean: vi.fn(),
}));
vi.mock('@cyanheads/mcp-ts-core/utils', async (original) => {
  const actual = await original<typeof import('@cyanheads/mcp-ts-core/utils')>();
  return {
    ...actual,
    fetchWithTimeout,
    createCounter: (...args: Parameters<typeof actual.createCounter>) =>
      args[0] === 'paleobiology.search.ocean_code'
        ? { add: addOcean }
        : actual.createCounter(...args),
  };
});

const place = "Field 'state': the value 'Québec' was not found in the database";
const counties = "Field 'county': the values 'Bréwster, Blorpland' were not found in the database";
const empty = { records: [], records_found: 0 };
beforeEach(() => {
  addOcean.mockClear();
  initIntervalIndex();
  initPbdbService(parseConfig());
  fetchWithTimeout.mockReset().mockImplementation(async () => Response.json(empty));
});
afterEach(() => setCanvas(undefined));

function both(result: Awaited<ReturnType<typeof runToolContract>>, ...terms: string[]) {
  expect(result.isError).toBeFalsy();
  for (const term of terms) {
    expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(term) });
    expect(result.content.some((block) => block.type === 'text' && block.text.includes(term))).toBe(
      true,
    );
  }
}
function params(index = 0) {
  return new URL(fetchWithTimeout.mock.calls[index]![0]).searchParams;
}

it('counts ocean selections once and never counts a GB alias alone', () => {
  const log = createMockLogger();
  const ctx = { ...createMockContext(), log };
  expect(resolveCountry('!GB,^GB,UK', ctx)).toBe('!UK,^UK,UK');
  expect(log.calls).toEqual([]);
  expect(addOcean).not.toHaveBeenCalled();
  const list = 'O1,O2,O3,O4,O5,O6,^O7';
  expect(resolveCountry(CountryFilterSchema.parse(list.toLowerCase()), ctx)).toBe(list);
  expect(log.calls).toMatchObject([
    { level: 'info', msg: 'PBDB country filter includes ocean codes' },
  ]);
  expect(addOcean).toHaveBeenCalledExactlyOnceWith(1);
});

it.each(['O0', 'O8', 'O9', 'O01', 'O2,!UK', 'US,,O2', 'EUR,^^O3'])(
  'rejects malformed %s before querying PBDB',
  async (country) => {
    const result = await runToolContract(searchOccurrencesTool, { country });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('O1–O7');
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  },
);

it('disabling oceans keeps country aliases and removes oceans from advertised grammar', async () => {
  vi.resetModules();
  vi.stubEnv('PBDB_OCEAN_CODES', 'false');
  try {
    const { searchCollectionsTool: tool } = await import(
      '@/mcp-server/tools/definitions/search-collections.tool.js'
    );
    const { initPbdbService: init } = await import('@/services/pbdb/pbdb-service.js');
    init(parseConfig());
    expect(tool.input.shape.country.description).not.toContain('O1');
    const rejected = await runToolContract(tool, { country: 'O2' });
    expect(rejected.isError).toBe(true);
    expect(fetchWithTimeout).not.toHaveBeenCalled();
    both(await runToolContract(tool, { country: 'gb' }), 'GB', 'UK');
    expect(params().get('cc')).toBe('UK');
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});

it.each([
  { match_name: 'T. rex' },
  { match_name: 'Canis l.' },
  { base_name: 'Ficus (Ficus)' },
  { base_name: 'Plantae:Ficus' },
  { taxon_name: 'Tyrannosaurus rex' },
])('keeps literal names and recorded patterns unchanged: %j', async (input) => {
  const result = await runToolContract(searchOccurrencesTool, input);
  expect(result.isError).toBeFalsy();
  expect(JSON.stringify(result)).not.toContain('pattern');
  expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
});

for (const tool of [searchCollectionsTool, searchOccurrencesTool, getDiversityTool]) {
  it(`${tool.name} distinguishes abbreviated species from full names`, async () => {
    both(await runToolContract(tool, { base_name: 'Canis l.' }), 'pattern', 'full literal name');
    const literal = await runToolContract(tool, { base_name: 'Canis lupus' });
    expect(literal.isError).toBeFalsy();
    expect(JSON.stringify(literal)).not.toContain('as a pattern');
  });
  it(`${tool.name} describes clade expressions and per-rock subtraction`, () => {
    for (const token of ['Dinosauria^Aves', 'Tyrannosauridae,Ceratopsidae', 'T.', '%', '_'])
      expect(tool.input.shape.base_name.description).toContain(token);
    expect(tool.input.shape.lithology.description).toContain('siliciclastic,^sandstone,^mudstone');
  });
  it(`${tool.name} normalizes combinations before the request, retaining every notice`, async () => {
    fetchWithTimeout.mockResolvedValueOnce(
      Response.json({ ...empty, warnings: [place, counties, 'bad lithology'] }),
    );
    const result = await runToolContract(tool, {
      base_name: 'Dinosauria:T. rex',
      country: '! gb , ^gb, O2',
      interval: 'Upper Jurassic–Lower Cretaceous,Mid Jurassic',
      state: 'Québec',
      county: 'Bréwster,Blorpland',
      lithology: 'bad',
    });
    both(
      result,
      'pattern',
      'GB',
      'UK',
      'Upper Jurassic',
      'Late Jurassic',
      'Lower Cretaceous',
      'Early Cretaceous',
      'Mid Jurassic',
      'Middle Jurassic',
      place,
      counties,
      'accent',
      'bad lithology',
    );
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
    expect(params().get('cc')).toBe('!UK,^UK,O2');
    expect(params().get('interval')).toBe('Late Jurassic-Early Cretaceous,Middle Jurassic');
  });
}

it.each([
  'T. rex',
  'Tyr. rex',
  'T.rex',
  'T% rex',
  'T_rannosaurus rex',
  'Aves,T. rex',
  'Dinosauria^T. rex',
  'Tyr.:Tyrannosaurus rex',
  'Canidae:Canis l.',
  'Ursus,Canis lu.',
  'Carnivora^Canis l.',
  'Canis sp.',
  'Canis l.pus',
])('discloses %s without another request', async (base_name) => {
  both(await runToolContract(searchOccurrencesTool, { base_name }), 'pattern', 'full literal name');
  expect(params().get('base_name')).toBe(base_name);
  expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
});

it('discloses abbreviated epithets in synonym searches', async () => {
  both(
    await runToolContract(searchOccurrencesTool, { taxon_name: 'Canis l.' }),
    'pattern',
    'full literal name',
  );
  expect(params().get('taxon_name')).toBe('Canis l.');
});

it.each(['A. fragilis', 'Anguis f.'])(
  'discloses single taxon selection for %s without homonym queries',
  async (name) => {
    fetchWithTimeout.mockResolvedValueOnce(
      Response.json({ records: [{ oid: 'txn:375954', nam: 'Anguis fragilis', rnk: 3 }] }),
    );
    both(await runToolContract(getTaxonTool, { name }), 'pattern', 'one match');
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
  },
);

for (const search of [searchCollectionsTool, searchOccurrencesTool]) {
  it(`${search.name} separates spelling from past-end guidance`, async () => {
    fetchWithTimeout.mockResolvedValueOnce(
      Response.json({ ...empty, records_found: 1, warnings: [place] }),
    );
    const result = await runToolContract(search, { state: 'Québec', offset: 1 });
    both(result, 'accent', 'Lower offset', 'past the end');
    expect(JSON.stringify(result)).not.toMatch(
      /filters themselves matched|Correct or remove|could not use/,
    );
  });
}

it('carries alias and pattern notices through staging, including warnings from the second request', async () => {
  const rows = [{ occurrence_no: '1' }, { occurrence_no: '2' }];
  fetchWithTimeout
    .mockResolvedValueOnce(Response.json({ records: [rows[0]], records_found: 2 }))
    .mockResolvedValueOnce(Response.json({ records: rows, records_found: 2, warnings: [place] }));
  setCanvas({
    acquire: async () => ({
      canvasId: 'knownCanvas1',
      registerTable: async (tableName: string) => ({ tableName, rowCount: 2 }),
    }),
  } as never);
  const result = await runToolContract(searchOccurrencesTool, {
    limit: 1,
    interval: 'upper Jurassic',
    country: 'gb,o2',
    taxon_name: 'T. rex',
    state: 'Québec',
  });
  both(result, 'pattern', 'GB', 'UK', 'Late Jurassic', 'accent', 'Staged');
  expect(addOcean).toHaveBeenCalledExactlyOnceWith(1);
  for (const index of [0, 1]) {
    expect(params(index).get('interval')).toBe('Late Jurassic');
    expect(params(index).get('cc')).toBe('UK,O2');
  }
});

it('resolves an alias offline before level exclusion', async () => {
  const result = await runToolContract(listIntervalsTool, {
    name: 'uPPer Jurassic',
    level: 'period',
  });
  both(result, 'uPPer Jurassic', 'Late Jurassic', 'level=period');
  expect(result.structuredContent).toMatchObject({ intervals: [], source: 'bundled_ics' });
  expect(fetchWithTimeout).not.toHaveBeenCalled();
});

it.each([
  'upper',
  'Lower',
  'Mid',
  'Middle Jurassic',
  'Uppercase Jurassic',
  'Nemakit-Daldynian',
  'Hedbergella sigali–H. delrioensis',
])('leaves %s alone when no whole prefix precedes a name', async (interval) => {
  const result = await runToolContract(searchCollectionsTool, { interval });
  expect(result.isError).toBeFalsy();
  expect(params().get('interval')).toBe(interval);
  expect(JSON.stringify(result)).not.toContain('substitution');
});

it('infers bin cuts from the converted span', async () => {
  const result = await runToolContract(getDiversityTool, {
    base_name: 'Dinosauria^Aves',
    interval: 'Upper Jurassic–Lower Cretaceous',
    resolution: 'period',
  });
  both(result, 'Late Jurassic', 'Early Cretaceous', 'partial bins', 'Jurassic', 'Cretaceous');
});

it.each(['Jurassic,', ', Jurassic', 'Jurassic, Jurassic'])(
  'preserves an exact PBDB lookup for one distinct name in %s',
  async (name) => {
    fetchWithTimeout.mockImplementation(async (url: URL) =>
      Response.json({
        records: new URL(url).pathname.endsWith('/intervals/list.json')
          ? [
              {
                interval_no: '15',
                interval_name: 'Jurassic',
                type: 'period',
                b_age: 201.4,
                t_age: 143.1,
              },
            ]
          : [],
      }),
    );
    const result = await runToolContract(listIntervalsTool, { name });
    expect(result.structuredContent).toMatchObject({
      source: 'pbdb_upstream',
      intervals: [{ name: 'Jurassic', interval_no: 15 }],
    });
    expect(JSON.stringify(result.content)).toContain('Jurassic');
  },
);

it.each(['Upper Jurassic,Cretaceous', 'Jurassic,Cretaceous', 'Jurassic,Unknown', ',,,'])(
  'never reports one member of %s as the single requested name',
  async (name) => {
    fetchWithTimeout.mockResolvedValueOnce(
      Response.json({
        records: [
          {
            interval_no: '14',
            interval_name: 'Cretaceous',
            type: 'period',
            b_age: 143.1,
            t_age: 66,
          },
        ],
      }),
    );
    const result = await runToolContract(listIntervalsTool, { name });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('interval_not_found');
  },
);

it('uses a subage only when the upstream spelling exists', async () => {
  fetchWithTimeout.mockImplementation(async (url: URL) =>
    Response.json({
      records: url.pathname.includes('timescales')
        ? []
        : [
            {
              interval_no: '654',
              interval_name: 'Late Maastrichtian',
              type: 'subage',
              b_age: 72.2,
              t_age: 66,
            },
          ],
    }),
  );
  const result = await runToolContract(listIntervalsTool, { name: 'Upper Maastrichtian' });
  expect(result.structuredContent).toMatchObject({
    intervals: [{ name: 'Late Maastrichtian' }],
    source: 'pbdb_upstream',
  });
  both(result, 'Upper Maastrichtian', 'Late Maastrichtian');
});

it('sends both forms together and prefers an exact literal even when returned second', async () => {
  fetchWithTimeout.mockImplementation(async (url: URL) =>
    Response.json({
      records: url.pathname.includes('timescales')
        ? []
        : [
            {
              interval_no: '654',
              interval_name: 'Late Maastrichtian',
              type: 'subage',
              b_age: 72.2,
              t_age: 66,
            },
            {
              interval_no: '999',
              interval_name: 'Upper Maastrichtian',
              type: 'subage',
              b_age: 72.2,
              t_age: 66,
            },
          ],
    }),
  );
  const result = await runToolContract(listIntervalsTool, { name: 'Upper Maastrichtian' });
  expect(result.structuredContent).toMatchObject({ intervals: [{ name: 'Upper Maastrichtian' }] });
  expect(result.structuredContent).not.toHaveProperty('notice');
  expect(params().get('name')).toBe('Upper Maastrichtian,Late Maastrichtian');
});

it('distinguishes an unknown alias from an upstream outage and quotes both spellings', async () => {
  for (const reason of ['interval_not_found', 'interval_lookup_unavailable']) {
    if (reason === 'interval_lookup_unavailable')
      fetchWithTimeout.mockRejectedValue(new McpError(JsonRpcErrorCode.Forbidden, 'unavailable'));
    const result = await runToolContract(listIntervalsTool, { name: 'Lower Blorgh' });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain(reason);
    for (const name of ['Lower Blorgh', 'Early Blorgh'])
      expect(JSON.stringify(result.content)).toContain(name);
  }
});

it('keeps both spellings in PBDB parameter rejections', async () => {
  fetchWithTimeout.mockRejectedValue(
    new McpError(JsonRpcErrorCode.InvalidParams, 'rejected', {
      statusCode: 400,
      responseBody: JSON.stringify({ errors: ['No valid interval names were given.'] }),
    }),
  );
  const result = await runToolContract(searchCollectionsTool, { interval: 'Upper Blorgh' });
  expect(result.isError).toBe(true);
  for (const name of ['Upper Blorgh', 'Late Blorgh'])
    expect(JSON.stringify(result.content)).toContain(name);
});
