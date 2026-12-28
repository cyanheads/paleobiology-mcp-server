/**
 * @fileoverview Taxon name-entry references through the real PBDB service.
 * @module tests/resources/taxon.resource
 */
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { taxonResource } from '@/mcp-server/resources/definitions/taxon.resource.js';
import { getTaxonTool } from '@/mcp-server/tools/definitions/get-taxon.tool.js';
import { initPbdbService } from '@/services/pbdb/pbdb-service.js';

const fetchMock = vi.fn<typeof fetch>();
const readTaxon = (taxonNo: number) =>
  taxonResource.handler(
    { taxon_no: String(taxonNo) },
    createMockContext({ errors: taxonResource.errors }),
  );
const textOf = (result: Awaited<ReturnType<typeof runToolContract>>) =>
  result.content.map((block) => ('text' in block ? block.text : '')).join('\n');

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  initPbdbService(parseConfig());
});
afterEach(() => vi.unstubAllGlobals());

it.each([undefined, 'txn:1', 'ref:9007199254740993'])(
  'preserves sparse matched identity when the reference is %s',
  async (rid) => {
    fetchMock.mockImplementation(async () =>
      Response.json({ records: [{ oid: 'txn:1', nam: 'Example', rnk: 5, rid }] }),
    );
    const result = await runToolContract(getTaxonTool, { taxon_no: 1 });
    expect(result.structuredContent).toMatchObject({ taxon_no: 1, accepted_no: 1 });
    expect(result.structuredContent).not.toHaveProperty('reference_no');
    expect(textOf(result)).not.toContain('reference_no');
    const resource = await readTaxon(1);
    expect(resource).toMatchObject({ taxon_no: 1, accepted_no: 1 });
    expect(resource).not.toHaveProperty('reference_no');
    expect(resource).not.toHaveProperty('homonyms');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [input] of fetchMock.mock.calls) {
      const url = new URL(String(input));
      expect(url.pathname).toMatch(/\/taxa\/single\.json$/);
      expect(url.searchParams.get('id')).toBe('txn:1');
    }
  },
);

it('gives the taxon recovery hint when PBDB has no record', async () => {
  fetchMock.mockImplementation(async () => Response.json({ records: [] }));
  await expect(readTaxon(1)).rejects.toMatchObject({
    code: JsonRpcErrorCode.NotFound,
    data: {
      reason: 'taxon_not_found',
      recovery: {
        hint: 'Run paleobiology_get_taxon by name to obtain a valid taxon_no, then retry.',
      },
    },
  });
});

it('keeps each name-entry reference attached to its own taxon record', async () => {
  fetchMock.mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.searchParams.has('match_name'))
      return Response.json({ records: [{ oid: 'txn:38614', nam: 'Aublysodon', rnk: 5 }] });
    if (url.pathname.endsWith('/list.json')) {
      return Response.json({
        records: [{ oid: 'txn:57588', nam: 'Ornithomimus grandis', rnk: 3, rid: 'ref:77927' }],
      });
    }
    return Response.json({
      records:
        url.searchParams.get('id') === 'txn:38606'
          ? [{ oid: 'txn:38606', nam: 'Tyrannosauridae', rnk: 9, rid: 'ref:17198' }]
          : [
              {
                oid: 'txn:38614',
                nam: 'Aublysodon',
                rnk: 5,
                acc: 'txn:38606',
                acn: 'Tyrannosauridae',
                acr: 9,
                tdf: 'nomen dubium',
                rid: 'ref:67912',
              },
            ],
    });
  });
  for (const selector of [{ name: 'Aublysodon' }, { taxon_no: 38614 }]) {
    const result = await runToolContract(getTaxonTool, { ...selector, show_children: true });
    expect(result.structuredContent).toMatchObject({
      taxon_no: 38614,
      accepted_no: 38606,
      reference_no: 67912,
      children: [{ taxon_no: 57588 }],
    });
    expect(result.structuredContent).not.toHaveProperty('children.0.reference_no');
    expect(result.structuredContent).not.toHaveProperty('homonyms');
    expect(textOf(result)).toContain('**reference_no:** 67912');
    expect(textOf(result)).not.toContain('77927');
  }
  expect(await readTaxon(38606)).toMatchObject({ taxon_no: 38606, reference_no: 17198 });
});

it('includes the name-entry reference in the taxon resource', async () => {
  fetchMock.mockImplementation(async () =>
    Response.json({
      records: [{ oid: 'txn:482540', nam: 'Tyrannosaurus mcraeensis', rnk: 3, rid: 'ref:87407' }],
    }),
  );
  expect(await readTaxon(482540)).toMatchObject({ taxon_no: 482540, reference_no: 87407 });
});

it('keeps matched authority, locality and ecology separate from accepted identity', async () => {
  const row = {
    oid: 'txn:63900',
    nam: 'Gorgosaurus sternbergi',
    rnk: 3,
    acc: 'txn:53194',
    acn: 'Gorgosaurus libratus',
    acr: 3,
    att: '(Matthew and Brown 1922)',
    tlo: 'col:11890',
    jdt: 'carnivore',
    jdtb: 'Coelurosauria',
  };
  fetchMock.mockImplementation(async () => Response.json({ records: [row] }));
  const expected = {
    taxon_no: 63900,
    accepted_no: 53194,
    authority: '(Matthew and Brown 1922)',
    type_collection_no: 11890,
    ecology: [{ trait: 'diet', value: 'carnivore', inherited_from: 'Coelurosauria' }],
  };
  for (const selector of [{ name: row.nam }, { taxon_no: 63900 }]) {
    const result = await runToolContract(getTaxonTool, selector);
    expect(result.structuredContent).toMatchObject(expected);
    for (const value of ['Matthew and Brown 1922', '11890', 'diet', 'carnivore', 'Coelurosauria']) {
      expect(textOf(result)).toContain(value);
    }
  }
  expect(await readTaxon(63900)).toMatchObject(expected);
  for (const [input] of fetchMock.mock.calls) {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/single.json')) {
      const blocks = url.searchParams.get('show')?.split(',');
      expect(blocks).toEqual(
        expect.arrayContaining(['attr', 'common', 'locality', 'ecospace', 'etbasis']),
      );
      expect(blocks).not.toContain('size');
    }
  }
});

it('preserves whole traits, with inheritance only for a different named basis', async () => {
  fetchMock.mockImplementation(async () =>
    Response.json({
      records: [
        {
          oid: 'txn:53940',
          nam: 'Coelurosauria',
          rnk: 25,
          nm2: 'coelurosaur',
          jev: 'terrestrial',
          jevb: 'Theropoda',
          jmo: 'actively mobile',
          jlh: 'ground dwelling, solitary',
          jlhb: 'Theropoda',
          jvs: 'limited',
          jvsb: 'Example',
          jdt: 'carnivore',
          jdtb: 'Coelurosauria',
          jre: 'oviparous, dispersal=direct/internal,mobile',
          jon: 'accretion,modification of parts',
        },
      ],
    }),
  );
  const result = await runToolContract(getTaxonTool, { taxon_no: 53940 });
  expect(result.structuredContent).toHaveProperty('common_name', 'coelurosaur');
  expect(result.structuredContent).toHaveProperty('ecology', [
    { trait: 'environment', value: 'terrestrial', inherited_from: 'Theropoda' },
    { trait: 'motility', value: 'actively mobile' },
    { trait: 'life_habit', value: 'ground dwelling, solitary', inherited_from: 'Theropoda' },
    { trait: 'vision', value: 'limited', inherited_from: 'Example' },
    { trait: 'diet', value: 'carnivore' },
    { trait: 'reproduction', value: 'oviparous, dispersal=direct/internal,mobile' },
    { trait: 'ontogeny', value: 'accretion,modification of parts' },
  ]);
  expect(textOf(result)).toContain('coelurosaur');
  expect(textOf(result)).toContain('ground dwelling, solitary');
  expect(textOf(result)).not.toContain('inherited from Coelurosauria');
  expect(await readTaxon(53940)).toHaveProperty('common_name', 'coelurosaur');
});

it.each([undefined, 'col:0', 'ref:12', 'col:9007199254740993'])(
  'omits unavailable traits and unusable type locality %s',
  async (tlo) => {
    fetchMock.mockImplementation(async () =>
      Response.json({
        records: [
          {
            oid: 'txn:67091',
            nam: 'Animalia',
            rnk: 23,
            att: '(Linnaeus 1758)',
            tlo,
            jdtb: 'Animalia',
          },
        ],
      }),
    );
    const result = await runToolContract(getTaxonTool, { taxon_no: 67091 });
    expect(result.structuredContent).toHaveProperty('authority', '(Linnaeus 1758)');
    for (const key of ['type_collection_no', 'common_name', 'ecology']) {
      expect(result.structuredContent).not.toHaveProperty(key);
      expect(textOf(result)).not.toContain(key);
    }
  },
);
