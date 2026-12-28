/**
 * @fileoverview Occurrence identity and stage assignments through PBDB's HTTP boundary.
 * @module tests/tools/occurrence-records
 */
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import {
  createFetchMock,
  createMockContext,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { occurrenceResource } from '@/mcp-server/resources/definitions/occurrence.resource.js';
import { searchOccurrencesTool } from '@/mcp-server/tools/definitions/search-occurrences.tool.js';
import { initPbdbService } from '@/services/pbdb/pbdb-service.js';

const rex = {
  occurrence_no: '139292',
  identified_name: 'Tyrannosaurus rex',
  accepted_name: 'Tyrannosaurus rex',
  reference_no: '4218',
  reid_no: '22878',
};

let records: object[];
let total: number;
const http = createFetchMock();

beforeEach(() => {
  initPbdbService(parseConfig());
  records = [rex];
  total = 1;
  http.route({
    match: /\/occs\/(list|single)\.json/,
    respond: () => Response.json({ records, records_found: total }),
  });
  http.install();
});
afterEach(() => {
  http.restore();
  http.reset();
});

async function search(input: object) {
  const result = await runToolContract(searchOccurrencesTool, input);
  expect(result.isError).toBeFalsy();
  const text = result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
  return { data: result.structuredContent, text };
}

it('keeps a single occurrence and its citation together on the recorded-name page', async () => {
  const { data, text } = await search({ match_name: 'Tyrannosaurus rex' });
  expect(data).toMatchObject({
    totalCount: 1,
    occurrences: [
      { occurrence_no: 139292, identified_name: 'Tyrannosaurus rex', reference_no: 4218 },
    ],
  });
  expect(text).toContain('**reference_no:** 4218');
  expect(text).not.toContain('**identified as:**');
  expect(new URL(http.calls[0]!.request.url).searchParams.get('match_name')).toBe(
    'Tyrannosaurus rex',
  );
});

it('rejects identification without a selector and disallows multiple identifications', async () => {
  const missing = await runToolContract(searchOccurrencesTool, { identification: 'original' });
  expect(missing.structuredContent).toMatchObject({
    error: {
      data: { reason: 'missing_filter', recovery: { hint: expect.stringContaining('match_name') } },
    },
  });
  expect(JSON.stringify(missing.content)).toContain('match_name');
  const invalid = await runToolContract(searchOccurrencesTool, {
    collection_no: 1,
    identification: 'all',
  });
  expect(invalid.isError).toBe(true);
  expect(JSON.stringify(invalid.content)).toContain('identification');
  expect(http.calls).toHaveLength(0);
});

it.each([
  [{ match_name: 'Laelaps incrassatus', identification: ' ' }, 0, true],
  [{ match_name: 'Laelaps incrassatus', identification: 'original' }, 0, false],
  [{ match_name: 'Laelaps incrassatus', identification: 'latest', offset: 3 }, 3, false],
  [{ taxon_name: 'Laelaps incrassatus' }, 0, false],
] as const)(
  'offers original identification only on a latest spelling miss (%j)',
  async (input, count, hint) => {
    records = [];
    total = count;
    const { data, text } = await search(input);
    expect(data).toMatchObject({
      totalCount: count,
      occurrences: [],
      notice: expect.stringContaining('timerule=major'),
    });
    expect(text.includes('retry match_name')).toBe(hint);
    expect(JSON.stringify(data).includes('retry match_name')).toBe(hint);
  },
);

it('preserves PBDB reasons, assigned stages and rock types independently', async () => {
  records = [
    {
      occurrence_no: '139242',
      identified_name: 'Gorgosaurus sternbergi n. sp.',
      accepted_name: 'Gorgosaurus libratus',
      difference: 'subjective synonym of',
      early_interval: 'Late Campanian',
      time_bins: 'Campanian',
      lithology1: 'sandstone',
      environment: '"channel"',
    },
    {
      ...rex,
      difference: 'rank change, species not entered',
      time_bins: '-',
      lithology2: '"shale"',
    },
    { occurrence_no: '14460', difference: 'species not entered', lithology1: 'not reported' },
    {
      occurrence_no: '10761',
      time_bins: 'Eifelian, Givetian',
      lithology1: 'lime mudstone',
      lithology2: 'grainstone',
    },
  ];
  total = 4;
  const { data, text } = await search({ base_name: 'Animalia', timerule: 'overlap' });
  const rows = searchOccurrencesTool.output.parse(data).occurrences;
  expect(rows[0]).toMatchObject({
    name_status: 'subjective synonym of',
    early_interval: 'Late Campanian',
    time_bins: 'Campanian',
    lithology: 'sandstone',
    environment: 'channel',
  });
  expect(rows[1]).toMatchObject({
    name_status: 'rank change, species not entered',
    secondary_lithology: 'shale',
  });
  expect(rows[1]).not.toHaveProperty('lithology');
  expect(rows[1]).not.toHaveProperty('time_bins');
  expect(rows[2]).toEqual({
    occurrence_no: 14460,
    name_status: 'species not entered',
    lithology: 'not reported',
  });
  expect(rows[3]).toEqual({
    occurrence_no: 10761,
    time_bins: 'Eifelian, Givetian',
    lithology: 'lime mudstone',
    secondary_lithology: 'grainstone',
  });
  for (const part of [
    'timerule=overlap',
    '**name status:** subjective synonym of',
    '**name status:** rank change, species not entered',
    '**name status:** species not entered',
    '**lithology:** not reported',
    '**secondary lithology:** shale',
    '**environment:** channel',
    '**time bins:** Eifelian, Givetian',
  ])
    expect(text).toContain(part);
  expect(text).not.toContain('**time bins:** -');
});

it('uses PBDB’s single-record default and leaves its raw name intact', async () => {
  records = [
    {
      ...rex,
      identified_name: 'Mesodma <small sp.>',
      difference: 'species not entered',
      time_bins: 'Campanian',
      lithology1: 'sandstone',
      lithology2: '"shale"',
      environment: '"channel"',
    },
  ];
  const row = await occurrenceResource.handler(
    { occurrence_no: '139292' },
    createMockContext({ errors: occurrenceResource.errors }),
  );
  expect(row).toMatchObject({
    reid_no: 22878,
    reference_no: 4218,
    identified_name: 'Mesodma <small sp.>',
    name_status: 'species not entered',
    time_bins: 'Campanian',
    lithology: 'sandstone',
    secondary_lithology: 'shale',
    environment: 'channel',
  });
  const url = new URL(http.calls[0]!.request.url);
  expect(url.pathname).toContain('/occs/single.json');
  expect(url.searchParams.has('timerule')).toBe(false);
  expect(url.searchParams.has('idtype')).toBe(false);
  expect(url.searchParams.get('show')?.split(',')).toEqual(
    expect.arrayContaining(['timebins', 'lith', 'env']),
  );
});

it('returns the latest identification ID unless the original was requested', async () => {
  const { data, text } = await search({ collection_no: 11917 });
  expect(new URL(http.calls[0]!.request.url).searchParams.get('idtype')).toBe('latest');
  expect(data).toMatchObject({ occurrences: [{ reid_no: 22878 }] });
  expect(text).toContain('**reid_no:** 22878');
  records = [
    { occurrence_no: '139292', identified_name: 'cf. Tyrannosaurus rex', reference_no: '4205' },
  ];
  total = 2;
  const original = await search({
    match_name: 'Tyrannosaurus rex',
    identification: ' original ',
    offset: 1,
  });
  const params = new URL(http.calls[1]!.request.url).searchParams;
  expect(params.get('idtype')).toBe('orig');
  expect(params.get('offset')).toBe('1');
  expect(original.data).toMatchObject({
    occurrences: [{ identified_name: 'cf. Tyrannosaurus rex', reference_no: 4205 }],
    notice: expect.stringContaining('identification=original'),
  });
  expect(original.text).toContain('identification=original');
  expect(original.text).not.toContain('reid_no');
});

it('escapes HTML-sensitive names in both Markdown slots only', async () => {
  records = [
    { occurrence_no: '162879', accepted_name: 'Mesodma', identified_name: 'Mesodma <small sp.>' },
    { occurrence_no: '1', accepted_name: 'X <large>', identified_name: 'X <large>' },
    { occurrence_no: '2', identified_name: 'Y <small>' },
    { occurrence_no: '3', identified_name: '"Tyrannosaurus" cf. rex' },
    { occurrence_no: '4' },
  ];
  total = 5;
  const { data, text } = await search({ base_name: 'Mesodma' });
  expect(text).toContain('**identified as:** Mesodma \\<small sp.>');
  expect(text).toContain('### X \\<large>');
  expect(text).not.toContain('**identified as:** X');
  expect(text).toContain('### Y \\<small>');
  expect(text).toContain('"Tyrannosaurus" cf. rex');
  expect(text).toContain('### occurrence #4');
  expect(data).toMatchObject({
    occurrences: [
      { identified_name: 'Mesodma <small sp.>' },
      { accepted_name: 'X <large>' },
      { identified_name: 'Y <small>' },
      { identified_name: '"Tyrannosaurus" cf. rex' },
      { occurrence_no: 4 },
    ],
  });
});
