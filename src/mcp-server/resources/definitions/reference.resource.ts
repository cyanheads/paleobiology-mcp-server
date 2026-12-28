/**
 * @fileoverview paleobiology://reference/{reference_no} — one bibliographic
 * reference. Mirror of paleobiology_get_references for a single id (same record,
 * same service method); tool-only clients reach the same data through that tool.
 * @module mcp-server/resources/definitions/reference.resource
 */

import { resource, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { getPbdbService } from '@/services/pbdb/pbdb-service.js';
import { PBDB_ATTRIBUTION } from '@/services/pbdb/types.js';

export const referenceResource = resource('paleobiology://reference/{reference_no}', {
  name: 'Bibliographic reference',
  title: 'paleobiology-mcp-server: bibliographic reference',
  description:
    'Read one bibliographic reference by its integer reference_no from paleobiology_get_taxon, paleobiology_search_occurrences or paleobiology_search_collections. Returns the formatted citation, authors, year, title, publication, volume, pages, and DOI, plus an attribution field with the data source and license.',
  mimeType: 'application/json',
  params: z.object({
    reference_no: z
      .string()
      .regex(/^[1-9]\d{0,14}$/, 'reference_no must be a positive integer.')
      .describe(
        'PBDB reference id (a bare positive integer), from the reference_no field of a taxon, occurrence or collection record.',
      ),
  }),
  errors: [
    {
      reason: 'time_limit_exceeded',
      code: JsonRpcErrorCode.Timeout,
      thrownBy: 'service',
      retryable: true,
      when: 'PBDB timed out while reading the reference.',
      recovery: 'Retry the same lookup later when PBDB is responding.',
    },
    {
      reason: 'reference_not_found',
      code: JsonRpcErrorCode.NotFound,
      severity: 'info',
      when: 'No PBDB reference has the given reference_no.',
      recovery:
        'Take a reference_no from paleobiology_get_taxon, paleobiology_search_occurrences or paleobiology_search_collections, then retry.',
    },
  ],
  async handler(params, ctx) {
    const referenceNo = Number(params.reference_no);
    const { references } = await getPbdbService().getReferences([referenceNo], ctx);
    const [reference] = references;
    if (!reference) {
      throw ctx.fail('reference_not_found', `No PBDB reference with reference_no ${referenceNo}.`, {
        ...ctx.recoveryFor('reference_not_found'),
      });
    }
    // Resources have no enrichment trailer, so the PBDB credit rides as a payload field.
    return { ...reference, attribution: PBDB_ATTRIBUTION };
  },
});
