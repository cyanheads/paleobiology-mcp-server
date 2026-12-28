/**
 * @fileoverview Exercises fossil-analysis tools and the taxon resource with captured PBDB records.
 * @module tests/tools/pbdb-analysis-contracts
 */
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { taxonResource } from '@/mcp-server/resources/definitions/taxon.resource.js';
import { getDiversityTool } from '@/mcp-server/tools/definitions/get-diversity.tool.js';
import { getTaxonTool } from '@/mcp-server/tools/definitions/get-taxon.tool.js';
import { listIntervalsTool } from '@/mcp-server/tools/definitions/list-intervals.tool.js';
import { searchCollectionsTool } from '@/mcp-server/tools/definitions/search-collections.tool.js';
import { searchOccurrencesTool } from '@/mcp-server/tools/definitions/search-occurrences.tool.js';
import { initIntervalIndex } from '@/services/intervals/interval-index.js';
import { initPbdbService } from '@/services/pbdb/pbdb-service.js';

const { fetchWithTimeout } = vi.hoisted(() => ({ fetchWithTimeout: vi.fn() }));
vi.mock('@cyanheads/mcp-ts-core/utils', async (importActual) => ({
  ...(await importActual<typeof import('@cyanheads/mcp-ts-core/utils')>()),
  fetchWithTimeout,
}));

const compactTaxa = [
  [{ oid: 'txn:52933', nam: 'Pteranodontidae', rnk: 'family', ext: '0' }, false, 'no (extinct)'],
  [{ oid: 'txn:83088', nam: 'Homo sapiens', rnk: 3, ext: '1' }, true, 'yes'],
  [{ oid: 'txn:61625', nam: 'Parvamussium thetidis', rnk: 'species' }, undefined, 'unknown'],
] as const;

function respond(data: object) {
  fetchWithTimeout.mockImplementation(async () => new Response(JSON.stringify(data)));
}

function rendered({ content }: Awaited<ReturnType<typeof runToolContract>>): string {
  return content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
}

describe('PBDB analysis contracts', () => {
  beforeEach(() => {
    fetchWithTimeout.mockReset();
    initPbdbService({} as never);
    initIntervalIndex();
  });

  const searches = [
    ['occurrences', (input: object) => runToolContract(searchOccurrencesTool, input)],
    ['collections', (input: object) => runToolContract(searchCollectionsTool, input)],
  ] as const;
  const analyses = [
    ...searches,
    ['diversity', (input: object) => runToolContract(getDiversityTool, input)],
  ] as const;

  describe.each(analyses)('%s selection', (name, run) => {
    it('leaves the default selection to PBDB in a single request', async () => {
      respond({ records: [], records_found: 0 });
      const result = await run({ base_name: 'Dinosauria' });
      expect(result.isError).toBeFalsy();
      expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
      const params = new URL(fetchWithTimeout.mock.calls[0]![0]).searchParams;
      for (const key of ['pres', 'idqual', 'timerule']) expect(params.has(key)).toBe(false);
      expect(rendered(result).includes('timerule=major')).toBe(name !== 'collections');
    });

    it.each([
      { preservation: ['regular'] },
      { preservation: ['form'] },
      { id_quality: 'certain' },
      { id_quality: 'uncertain' },
      { id_quality: 'new' },
      { preservation: ['regular', 'ichno'], id_quality: 'genus_certain' },
    ])('sends %j once and echoes empty selectors', async ({ preservation, id_quality }) => {
      respond({ records: [], records_found: 0, warnings: ['unresolved name'] });
      const result = await run({
        base_name: 'Dinosauria',
        interval: 'Mesozoic',
        preservation,
        id_quality,
      });
      expect(result.isError).toBeFalsy();
      expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
      const params = new URL(fetchWithTimeout.mock.calls[0]![0]).searchParams;
      expect(params.get('pres')).toBe(preservation?.join(',') ?? null);
      expect(params.get('idqual')).toBe(id_quality ?? null);
      for (const part of [
        'unresolved name',
        'timerule=major',
        'interval=Mesozoic',
        ...(preservation ? [`preservation=${preservation}`] : []),
        ...(id_quality ? [`id_quality=${id_quality}`] : []),
      ]) {
        expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(part) });
        expect(rendered(result)).toContain(part);
      }
    });

    it('accepts a single preservation class through framework argument repair', async () => {
      respond({ records: [], records_found: 0 });
      const result = await run({ base_name: 'Dinosauria', preservation: 'form' });
      expect(result.isError).toBeFalsy();
      expect(new URL(fetchWithTimeout.mock.calls[0]![0]).searchParams.get('pres')).toBe('form');
      expect(rendered(result)).toContain('preservation=form');
    });

    it.each([
      { preservation: [] },
      { preservation: ['regular', 'bad'] },
      { preservation: 'bad' },
      { id_quality: 'bad' },
      { timerule: 'defined' },
    ])('rejects %j before fetch', async (input) => {
      respond({ records: [], records_found: 0 });
      const result = await run({ base_name: 'Dinosauria', ...input });
      expect(result.isError).toBe(true);
      expect(rendered(result)).toContain(Object.keys(input)[0]);
      expect(fetchWithTimeout).not.toHaveBeenCalled();
    });

    it.each([{ timerule: 'overlap' }, { id_quality: 'certain' }, { preservation: ['form'] }])(
      'requires a selector besides %j',
      async (input) => {
        respond({ records: [], records_found: 0 });
        const result = await run(input);
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          error: { data: { reason: 'missing_filter', recovery: { hint: expect.any(String) } } },
        });
        expect(rendered(result)).toContain('missing_filter');
        expect(fetchWithTimeout).not.toHaveBeenCalled();
      },
    );
  });

  describe.each(searches)('%s time selection', (name, run) => {
    it.each([
      { interval: 'Maastrichtian', timerule: 'contain' },
      { max_ma: 72, timerule: 'overlap' },
      { min_ma: 0, timerule: 'major' },
      { min_ma: 66, timerule: '  ', id_quality: '' },
      { interval: 'Maastrichtian' },
    ])('reports the effective rule past the end for %j', async (input) => {
      respond({ records: [], records_found: 5 });
      const result = await run({ ...input, offset: 5 });
      expect(result.isError).toBeFalsy();
      const params = new URL(fetchWithTimeout.mock.calls[0]![0]).searchParams;
      const rule = input.timerule?.trim() || null;
      expect(params.get('timerule')).toBe(rule);
      expect(params.has('idqual')).toBe(false);
      for (const part of ['Offset 5 is past the end', `timerule=${rule ?? 'major'}`]) {
        expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(part) });
        expect(rendered(result)).toContain(part);
      }
    });

    it('reports a rule without a time window only for stage assignments', async () => {
      respond({ records: [], records_found: 0 });
      const result = await run({ base_name: 'Dinosauria', timerule: 'contain', interval: ' ' });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        notice: expect.stringContaining('base_name=Dinosauria'),
      });
      if (name === 'collections') expect(JSON.stringify(result)).not.toContain('timerule');
      else {
        expect(result.structuredContent).toMatchObject({
          notice: expect.stringContaining('timerule=contain'),
        });
        expect(rendered(result)).toContain('timerule=contain');
      }
    });
  });

  it.each([
    [undefined, 41, 'collection', 'occurrences in locality'],
    ['Dinosauria', 5, 'taxon_filter', 'occurrences matching taxon filter'],
  ] as const)(
    'preserves the count scope at locality 11582 for form taxa with clade %s',
    async (base_name, n_occs, scope, label) => {
      respond({ records_found: 1, records: [{ collection_no: '11582', n_occs }] });
      const result = await runToolContract(searchCollectionsTool, {
        collection_no: [11582],
        base_name,
        preservation: ['form'],
      });
      expect(result.structuredContent).toMatchObject({
        totalCount: 1,
        collections: [{ collection_no: 11582, n_occs, n_occs_scope: scope }],
      });
      const params = new URL(fetchWithTimeout.mock.calls[0]![0]).searchParams;
      expect(params.get('pres')).toBe('form');
      expect(params.get('base_name')).toBe(base_name ?? null);
      expect(rendered(result)).toContain(`**${label}:** ${n_occs}`);
      expect(rendered(result)).toContain(`**n_occs_scope:** ${scope}`);
    },
  );

  it.each(compactTaxa)(
    'mirrors compact extant status through tool and resource for $oid',
    async (record, status, label) => {
      respond({ records: [record] });
      const taxonNo = record.oid.slice(4);
      const tool = await runToolContract(getTaxonTool, { taxon_no: Number(taxonNo) });
      const resource = await taxonResource.handler(
        { taxon_no: taxonNo },
        createMockContext({ errors: taxonResource.errors }),
      );
      expect(tool.isError).toBeFalsy();
      if (status === undefined) {
        expect(tool.structuredContent).not.toHaveProperty('extant');
        expect(resource).not.toHaveProperty('extant');
      } else {
        expect(tool.structuredContent).toHaveProperty('extant', status);
        expect(resource).toHaveProperty('extant', status);
      }
      expect(rendered(tool)).toContain(`**extant:** ${label}`);
    },
  );

  it('serves PBDB international ages offline on both representations', async () => {
    const result = await runToolContract(listIntervalsTool, { name: 'Induan' });
    expect(result.structuredContent).toMatchObject({
      source: 'bundled_ics',
      intervals: [{ name: 'Induan', min_ma: 250.8, max_ma: 251.902 }],
    });
    expect(rendered(result)).toContain('250.8');
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });

  it('requests the diversity summary and preserves sparse counters on both representations', async () => {
    respond({
      records: [{ interval_name: 'Late Pleistocene', max_ma: 0.129, min_ma: 0.0117, n_occs: 9173 }],
      summary: { n_occs: 125037, bin_total: 100416, imprecise_time: 24621, imprecise_taxon: 40372 },
    });
    const result = await runToolContract(getDiversityTool, {
      base_name: 'Mammalia',
      count: 'species',
    });
    expect(result.isError).toBeFalsy();
    const params = new URL(fetchWithTimeout.mock.calls[0]![0]).searchParams;
    expect(params.has('datainfo')).toBe(true);
    expect(params.has('timerule')).toBe(false);
    expect(result.structuredContent).toMatchObject({
      summary: { n_occs: 125037, bin_total: 100416, imprecise_time: 24621, imprecise_taxon: 40372 },
      notice: expect.stringContaining('timerule=major'),
    });
    expect(result.structuredContent).not.toHaveProperty('summary.missing_taxon');
    for (const value of ['125037', '100416', '24621', '40372', 'timerule=major']) {
      expect(rendered(result)).toContain(value);
    }
  });

  it.each(['contain', 'overlap'])(
    'applies %s with subdivision filters and echoes empty-result selectors',
    async (timerule) => {
      respond({ records: [], warnings: ['Test PBDB locality warning'] });
      const result = await runToolContract(getDiversityTool, {
        base_name: 'Dinosauria',
        country: 'US',
        state: 'Texas',
        county: 'Brewster',
        timerule,
      });
      const params = new URL(fetchWithTimeout.mock.calls[0]![0]).searchParams;
      expect(Object.fromEntries(params)).toMatchObject({
        cc: 'US',
        state: 'Texas',
        county: 'Brewster',
        timerule,
      });
      expect(result.structuredContent).not.toHaveProperty('summary');
      for (const value of [
        `timerule=${timerule}`,
        'state=Texas',
        'county=Brewster',
        'Test PBDB locality warning',
      ]) {
        expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(value) });
        expect(rendered(result)).toContain(value);
      }
    },
  );

  it('preserves a bin count above the scanned count, an explicit zero and a missing-hierarchy count', async () => {
    respond({
      records: [{ interval_name: 'Meghalayan', max_ma: 0.0042, min_ma: 0, n_occs: 8107 }],
      summary: { n_occs: 125037, bin_total: 253024, imprecise_taxon: 0, missing_taxon: 5018 },
    });
    const result = await runToolContract(getDiversityTool, {
      base_name: 'Mammalia',
      state: ' ',
      county: '',
      timerule: 'overlap',
    });
    const params = new URL(fetchWithTimeout.mock.calls[0]![0]).searchParams;
    expect(params.has('state')).toBe(false);
    expect(params.has('county')).toBe(false);
    expect(result.structuredContent).toHaveProperty('summary', {
      n_occs: 125037,
      bin_total: 253024,
      imprecise_taxon: 0,
      missing_taxon: 5018,
    });
    expect(rendered(result)).toContain('**bin_total:** 253024');
    expect(rendered(result)).toContain('**imprecise_taxon:** 0');
    expect(rendered(result)).toContain('**missing_taxon:** 5018');
  });

  it('rejects unadvertised rules before calling PBDB', async () => {
    const result = await runToolContract(getDiversityTool, {
      base_name: 'Mammalia',
      timerule: 'buffer',
    });
    expect(result.isError).toBe(true);
    expect(rendered(result)).toContain('timerule');
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });
});
