/**
 * @fileoverview Tests for the paleobiology://occurrence/{occurrence_no} and
 * paleobiology://taxon/{taxon_no} resources. Covers the happy path, the taxon
 * resource mirroring the get_taxon tool exactly (FAD/LAD lifted top-level, no
 * range{} wrapper), the not-found contract remap (occurrence_not_found /
 * taxon_not_found), the no-leak hardening (a clean typed not-found carries only
 * its reason — never the upstream statusCode/responseBody/requestId), the param
 * regex rejecting non-integer ids, the PBDB attribution both payloads carry
 * (resources have no enrichment trailer to ride), and a non-not-found error
 * bubbling unchanged.
 *
 * getPbdbService() is mocked per-test; isNotFoundError() (the real predicate
 * the resources remap on) stays live via importActual.
 * @module tests/resources/occurrence.resource
 */

import { JsonRpcErrorCode, McpError, notFound } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeOccurrence } from '@/services/pbdb/pbdb-service.js';
import type { Occurrence, Taxon } from '@/services/pbdb/types.js';
import { PBDB_ATTRIBUTION } from '@/services/pbdb/types.js';
import { expectMcpError } from '../helpers/expect-error.js';

const getOccurrence = vi.fn();
const getTaxon = vi.fn();

vi.mock('@/services/pbdb/pbdb-service.js', async (importActual) => {
  const actual = await importActual<typeof import('@/services/pbdb/pbdb-service.js')>();
  return { ...actual, getPbdbService: () => ({ getOccurrence, getTaxon }) };
});

const { occurrenceResource } = await import(
  '@/mcp-server/resources/definitions/occurrence.resource.js'
);
const { taxonResource } = await import('@/mcp-server/resources/definitions/taxon.resource.js');
const { getTaxonTool } = await import('@/mcp-server/tools/definitions/get-taxon.tool.js');

/**
 * Both resources declare a params schema; `params` is optional on
 * `ResourceDefinition`, so pin it once here. A resource that ever loses its
 * schema fails this file loudly instead of silently skipping validation.
 */
const occurrenceParams = occurrenceResource.params;
const taxonParams = taxonResource.params;
if (!occurrenceParams || !taxonParams) {
  throw new Error('occurrence and taxon resources must declare a params schema.');
}

it.each([
  ['00000000000000000001', 1],
  ['9007199254740991', Number.MAX_SAFE_INTEGER],
] as const)('passes safe digit string %s to both lookups without rounding', async (raw, id) => {
  getOccurrence.mockResolvedValueOnce({ occurrence_no: id });
  getTaxon.mockResolvedValueOnce({
    taxon_no: id,
    name: 'Example',
    rank: 'genus',
    accepted_no: id,
    accepted_name: 'Example',
    accepted_rank: 'genus',
    classification: {},
    range: {},
  });
  await occurrenceResource.handler(
    occurrenceParams.parse({ occurrence_no: raw }),
    createMockContext({ errors: occurrenceResource.errors }),
  );
  await taxonResource.handler(
    taxonParams.parse({ taxon_no: raw }),
    createMockContext({ errors: taxonResource.errors }),
  );
  expect(getOccurrence).toHaveBeenLastCalledWith(id, expect.anything());
  expect(getTaxon).toHaveBeenLastCalledWith(
    { taxonNo: id, showChildren: false },
    expect.anything(),
  );
});

it.each(['0', '000', '9007199254740992', '999999999999999999999', '9'.repeat(400)])(
  'rejects %s before either PBDB lookup',
  async (raw) => {
    getOccurrence.mockReset();
    getTaxon.mockReset();
    await expect
      .soft(
        occurrenceResource.handler(
          occurrenceParams.parse({ occurrence_no: raw }),
          createMockContext({ errors: occurrenceResource.errors }),
        ),
      )
      .rejects.toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        message: 'occurrence_no must be a positive safe integer.',
        data: {
          reason: 'invalid_occurrence_no',
          recovery: { hint: expect.stringContaining('paleobiology_search_occurrences') },
        },
      });
    await expect
      .soft(
        taxonResource.handler(
          taxonParams.parse({ taxon_no: raw }),
          createMockContext({ errors: taxonResource.errors }),
        ),
      )
      .rejects.toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        message: 'taxon_no must be a positive safe integer.',
        data: {
          reason: 'invalid_taxon_no',
          recovery: { hint: expect.stringContaining('paleobiology_get_taxon') },
        },
      });
    expect(getOccurrence).not.toHaveBeenCalled();
    expect(getTaxon).not.toHaveBeenCalled();
  },
);

describe('paleobiology://occurrence/{occurrence_no}', () => {
  beforeEach(() => {
    getOccurrence.mockReset();
  });

  it('returns the occurrence record for a valid id', async () => {
    const occ: Occurrence = {
      occurrence_no: 139292,
      accepted_name: 'Tyrannosaurus rex',
      max_ma: 72.2,
      min_ma: 66,
    };
    getOccurrence.mockResolvedValue(occ);
    const ctx = createMockContext({ errors: occurrenceResource.errors });
    const params = occurrenceParams.parse({ occurrence_no: '139292' });
    const result = await occurrenceResource.handler(params, ctx);

    expect(result).toMatchObject({ occurrence_no: 139292, accepted_name: 'Tyrannosaurus rex' });
    // The string param is coerced to a number before reaching the service.
    expect(getOccurrence).toHaveBeenCalledWith(139292, ctx);
  });

  it.each([
    { occurrence_no: '3472', abund_value: '25', abund_unit: '%-specimens' },
    { occurrence_no: '3468' },
    { occurrence_no: '1', abund_unit: 'rank' },
    { occurrence_no: '2', abund_value: '0' },
  ])('returns only recorded abundance fields for $occurrence_no', async (record) => {
    getOccurrence.mockResolvedValue(normalizeOccurrence(record));
    const result = await occurrenceResource.handler(
      occurrenceParams.parse({ occurrence_no: record.occurrence_no }),
      createMockContext({ errors: occurrenceResource.errors }),
    );
    expect(result).toStrictEqual({
      ...record,
      occurrence_no: Number(record.occurrence_no),
      attribution: PBDB_ATTRIBUTION,
    });
  });

  it('credits PBDB on the payload — resources have no enrichment trailer to ride', async () => {
    getOccurrence.mockResolvedValue({ occurrence_no: 139292 } satisfies Occurrence);
    const ctx = createMockContext({ errors: occurrenceResource.errors });
    const params = occurrenceParams.parse({ occurrence_no: '139292' });
    const result = (await occurrenceResource.handler(params, ctx)) as { attribution?: string };
    expect(result.attribution).toBe(PBDB_ATTRIBUTION);
    expect(result.attribution).toBe(
      'Data from the Paleobiology Database (paleobiodb.org), CC0 1.0.',
    );
  });

  it('preserves genuine ranks and omits unspecified markers on the resource (#41)', async () => {
    getOccurrence.mockResolvedValue(
      normalizeOccurrence({
        occurrence_no: '130294',
        phylum: 'Chordata',
        family: 'NO_FAMILY_SPECIFIED',
        genus: 'Protarchaeopteryx',
      }),
    );
    const result = await occurrenceResource.handler(
      occurrenceParams.parse({ occurrence_no: '130294' }),
      createMockContext({ errors: occurrenceResource.errors }),
    );
    expect(result).toMatchObject({
      classification: { phylum: 'Chordata', genus: 'Protarchaeopteryx' },
      attribution: PBDB_ATTRIBUTION,
    });
    expect(JSON.stringify(result)).not.toContain('NO_FAMILY_SPECIFIED');
  });

  it('rejects a non-integer occurrence_no at the param boundary', () => {
    expect(() => occurrenceParams.parse({ occurrence_no: 'abc' })).toThrow();
    expect(() => occurrenceParams.parse({ occurrence_no: '12.5' })).toThrow();
  });

  it('remaps a service not-found to the occurrence_not_found reason without leaking raw status', async () => {
    getOccurrence.mockRejectedValue(notFound('PBDB found no match during getOccurrence.'));
    const ctx = createMockContext({ errors: occurrenceResource.errors });
    const params = occurrenceParams.parse({ occurrence_no: '999999999' });

    const err = await expectMcpError(() => occurrenceResource.handler(params, ctx));
    expect(err.code).toBe(JsonRpcErrorCode.NotFound);
    expect(err.data?.reason).toBe('occurrence_not_found');
    expect(err.data).not.toHaveProperty('statusCode');
    expect(err.data).not.toHaveProperty('responseBody');
    expect(err.data).not.toHaveProperty('requestId');
    expect(JSON.stringify(err.data)).toMatch(/paleobiology_search_occurrences/);
  });

  it('bubbles a non-not-found service error unchanged', async () => {
    getOccurrence.mockRejectedValue(
      new McpError(JsonRpcErrorCode.ServiceUnavailable, 'PBDB is down.'),
    );
    const ctx = createMockContext({ errors: occurrenceResource.errors });
    const params = occurrenceParams.parse({ occurrence_no: '1' });
    await expect(occurrenceResource.handler(params, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
    });
  });
});

describe('paleobiology://taxon/{taxon_no}', () => {
  /** A nested-range service taxon — what getTaxon returns before shaping. */
  function rangedTaxon(): Taxon {
    return {
      taxon_no: 54833,
      name: 'Tyrannosaurus',
      accepted_no: 54833,
      accepted_rank: 'genus',
      accepted_name: 'Tyrannosaurus',
      rank: 'genus',
      parent_no: 92294,
      parent_name: 'Tyrannosaurini',
      classification: { class: 'Reptilia', family: 'Tyrannosauridae' },
      extant: false,
      occurrence_count: 86,
      range: {
        first_appearance: { max_ma: 83.6, min_ma: 72.2, interval: 'Campanian' },
        last_appearance: { max_ma: 72.2, min_ma: 66, interval: 'Maastrichtian' },
      },
    };
  }

  beforeEach(() => {
    getTaxon.mockReset();
  });

  it('lifts FAD/LAD to the top level — never wraps them in a range{} object', async () => {
    getTaxon.mockResolvedValue(rangedTaxon());
    const ctx = createMockContext({ errors: taxonResource.errors });
    const params = taxonParams.parse({ taxon_no: '54833' });
    const result = await taxonResource.handler(params, ctx);

    expect(result).toMatchObject({
      taxon_no: 54833,
      accepted_name: 'Tyrannosaurus',
      rank: 'genus',
      first_appearance: { max_ma: 83.6, min_ma: 72.2, interval: 'Campanian' },
      last_appearance: { max_ma: 72.2, min_ma: 66, interval: 'Maastrichtian' },
    });
    // Regression for the range{}-wrapping bug: the nested shape must be gone.
    expect(result).not.toHaveProperty('range');
    expect(getTaxon).toHaveBeenCalledWith({ taxonNo: 54833, showChildren: false }, ctx);
  });

  it('returns the identical shape to the paleobiology_get_taxon tool (true mirror)', async () => {
    getTaxon.mockResolvedValue(rangedTaxon());

    const resourceResult = await taxonResource.handler(
      taxonParams.parse({ taxon_no: '54833' }),
      createMockContext({ errors: taxonResource.errors }),
    );
    const toolCtx = createMockContext({ errors: getTaxonTool.errors });
    const toolResult = await getTaxonTool.handler(
      getTaxonTool.input.parse({ taxon_no: 54833 }),
      toolCtx,
    );

    // Same service taxon → identical domain contract on both surfaces, both valid
    // against the tool's TaxonOutputSchema. The tool credits PBDB through its
    // attribution enrichment (merged into structuredContent by the framework); the
    // resource, which has no enrichment mechanism, carries the same string as a
    // plain payload field — so the two wire surfaces still agree.
    expect(resourceResult).toEqual({ ...toolResult, attribution: PBDB_ATTRIBUTION });
    expect(getEnrichment(toolCtx).attribution).toBe(PBDB_ATTRIBUTION);
    expect(resourceResult).toEqual(expect.schemaMatching(getTaxonTool.output));
  });

  it('credits PBDB on the payload — resources have no enrichment trailer to ride', async () => {
    getTaxon.mockResolvedValue(rangedTaxon());
    const ctx = createMockContext({ errors: taxonResource.errors });
    const params = taxonParams.parse({ taxon_no: '54833' });
    const result = (await taxonResource.handler(params, ctx)) as { attribution?: string };
    expect(result.attribution).toBe(PBDB_ATTRIBUTION);
    expect(result.attribution).toBe(
      'Data from the Paleobiology Database (paleobiodb.org), CC0 1.0.',
    );
  });

  it('rejects a non-integer taxon_no at the param boundary', () => {
    expect(() => taxonParams.parse({ taxon_no: 'Tyrannosaurus' })).toThrow();
  });

  it('remaps a service not-found to the taxon_not_found reason without leaking raw status', async () => {
    getTaxon.mockRejectedValue(notFound('PBDB found no match during getTaxon.'));
    const ctx = createMockContext({ errors: taxonResource.errors });
    const params = taxonParams.parse({ taxon_no: '88888888' });

    const err = await expectMcpError(() => taxonResource.handler(params, ctx));
    expect(err.code).toBe(JsonRpcErrorCode.NotFound);
    expect(err.data?.reason).toBe('taxon_not_found');
    expect(err.data).not.toHaveProperty('statusCode');
    expect(err.data).not.toHaveProperty('responseBody');
  });
});
