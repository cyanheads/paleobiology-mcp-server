/**
 * @fileoverview paleobiology://taxon/{taxon_no} — one taxon record + fossil range.
 * Mirror of paleobiology_get_taxon by taxon_no (matched and accepted identity, classification,
 * parent, FAD/LAD range). The same data is reachable for tool-only clients via
 * paleobiology_get_taxon.
 * @module mcp-server/resources/definitions/taxon.resource
 */

import { resource, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { shapeTaxon } from '@/mcp-server/tools/definitions/get-taxon.tool.js';
import { getPbdbService, isNotFoundError } from '@/services/pbdb/pbdb-service.js';
import type { Taxon } from '@/services/pbdb/types.js';
import { PBDB_ATTRIBUTION } from '@/services/pbdb/types.js';

export const taxonResource = resource('paleobiology://taxon/{taxon_no}', {
  name: 'Taxon record',
  title: 'paleobiology-mcp-server: taxon record',
  description:
    "Read one matched taxon by integer taxon_no. Returns its name, own rank, classification, parent, authority, common name, type collection ID, ecology, occurrence count and first/last appearance range when available. The accepted_no, accepted_name and accepted_rank identify the accepted taxon separately, and status carries PBDB's taxonomic opinion. When present, reference_no identifies the publication PBDB used to enter the matched name and resolves through paleobiology_get_references. Includes PBDB attribution.",
  mimeType: 'application/json',
  params: z.object({
    taxon_no: z
      .string()
      .regex(/^\d+$/, 'taxon_no must be a positive integer.')
      .describe(
        'PBDB taxon id (a bare positive integer), from paleobiology_get_taxon or an occurrence accepted_no.',
      ),
  }),
  errors: [
    {
      reason: 'time_limit_exceeded',
      code: JsonRpcErrorCode.Timeout,
      thrownBy: 'service',
      retryable: true,
      when: 'PBDB timed out while reading the taxon.',
      recovery: 'Retry the same lookup later when PBDB is responding.',
    },
    {
      reason: 'invalid_taxon_no',
      code: JsonRpcErrorCode.ValidationError,
      when: 'taxon_no is zero or exceeds the safe integer range.',
      recovery: 'Use a positive taxon_no returned by paleobiology_get_taxon.',
    },
    {
      reason: 'taxon_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No PBDB taxon has the given taxon_no.',
      recovery: 'Run paleobiology_get_taxon by name to obtain a valid taxon_no, then retry.',
    },
  ],
  async handler(params, ctx) {
    const taxonNo = Number(params.taxon_no);
    if (!Number.isSafeInteger(taxonNo) || taxonNo < 1) {
      throw ctx.fail('invalid_taxon_no', 'taxon_no must be a positive safe integer.', {
        ...ctx.recoveryFor('invalid_taxon_no'),
      });
    }
    let taxon: Taxon;
    try {
      taxon = await getPbdbService().getTaxon({ taxonNo, showChildren: false }, ctx);
    } catch (err) {
      if (isNotFoundError(err)) {
        throw ctx.fail('taxon_not_found', `No taxon with taxon_no ${taxonNo}.`, {
          ...ctx.recoveryFor('taxon_not_found'),
        });
      }
      throw err;
    }
    // Shape through the same helper as paleobiology_get_taxon so this resource is a
    // true mirror of the tool — FAD/LAD lifted top-level, identical TaxonOutput shape.
    // The tool credits PBDB through its `attribution` enrichment; resources have no
    // enrichment mechanism, so the PBDB credit rides as a plain payload field and
    // every PBDB-returning surface self-credits.
    return { ...shapeTaxon(taxon), attribution: PBDB_ATTRIBUTION };
  },
});
