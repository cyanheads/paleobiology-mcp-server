/**
 * @fileoverview paleobiology_search_collections — fossil localities by area + interval.
 * Returns localities with their strata, lithology, depositional environment, and
 * scoped occurrence-record count — a find-then-drill-in index. Paged inline (limit/offset),
 * truncation disclosed. No canvas spill.
 * @module mcp-server/tools/definitions/search-collections.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { blankAsUnset } from '@/mcp-server/tools/blank-as-unset.js';
import { CountryFilterSchema } from '@/mcp-server/tools/country-filter.js';
import { oneLine } from '@/mcp-server/tools/one-line.js';
import { ENVIRONMENTS, resolveSearchLimit, searchLimitSchema } from '@/mcp-server/tools/paging.js';
import {
  emitNotice,
  ignoredFilterNotice,
  intervalPrecedenceNotice,
  joinNotices,
} from '@/mcp-server/tools/pbdb-notices.js';
import { getPbdbService } from '@/services/pbdb/pbdb-service.js';
import type { CollectionFilter } from '@/services/pbdb/types.js';
import { PBDB_ATTRIBUTION } from '@/services/pbdb/types.js';

const COLLECTION_IDS_PER_BATCH = 1_000;
const COLLECTION_ID_INPUT_MAX = 10_000;
const UNKNOWN_ID_NOTICE_MAX = 20;

const CollectionSchema = z
  .object({
    collection_no: z
      .number()
      .int()
      .describe(
        'PBDB collection (locality) ID. Pass it as the single collection_no filter on paleobiology_search_occurrences to see the fauna found here.',
      ),
    collection_name: z.string().optional().describe('Locality name, when recorded.'),
    lng: z
      .number()
      .optional()
      .describe('MODERN longitude of the locality (where the rock is today).'),
    lat: z
      .number()
      .optional()
      .describe('MODERN latitude of the locality (where the rock is today).'),
    paleolng: z.number().optional().describe('Reconstructed longitude at deposition.'),
    paleolat: z.number().optional().describe('Reconstructed latitude at deposition.'),
    paleomodel: z.string().optional().describe('PBDB model used for the paleocoordinates.'),
    early_interval: z
      .string()
      .optional()
      .describe('Named interval of the older age bound, e.g. "Late Maastrichtian".'),
    late_interval: z
      .string()
      .optional()
      .describe('Named interval of the younger bound — present when the age spans two intervals.'),
    max_ma: z.number().optional().describe('Older age bound in millions of years ago.'),
    min_ma: z.number().optional().describe('Younger age bound in millions of years ago.'),
    formation: z.string().optional().describe('Geologic formation, when recorded.'),
    geological_group: z.string().optional().describe('Geologic group, when recorded.'),
    member: z.string().optional().describe('Geologic member, when recorded.'),
    lithology: z.string().optional().describe('Primary lithology (rock type), when recorded.'),
    secondary_lithology: z.string().optional().describe('Second lithology, when recorded by PBDB.'),
    lithology_description: z
      .string()
      .optional()
      .describe('Plain-text lithology description with paragraph and line breaks, when recorded.'),
    environment: z
      .string()
      .optional()
      .describe(
        'Depositional environment as PBDB recorded it (finer than the filter enum), when known.',
      ),
    cc: z.string().optional().describe('ISO 3166-1 alpha-2 country code, when known.'),
    state: z.string().optional().describe('State/province, when known.'),
    county: z.string().optional().describe('County, when known.'),
    n_occs: z
      .number()
      .optional()
      .describe('Number of fossil occurrence records at this locality within n_occs_scope.'),
    n_occs_scope: z
      .enum(['collection', 'taxon_filter'])
      .optional()
      .describe(
        'Scope of n_occs: collection counts all occurrence records; taxon_filter counts records matching base_name or base_id, including descendants and synonyms.',
      ),
    reference_no: z
      .number()
      .int()
      .optional()
      .describe(
        'PBDB bibliographic reference id — the publication this collection was entered from. Resolve it to a full citation with paleobiology_get_references.',
      ),
  })
  .describe('A fossil collection (locality) with its age, strata, lithology, and environment.');

export const searchCollectionsTool = tool('paleobiology_search_collections', {
  title: 'paleobiology-mcp-server: search fossil collections',
  description:
    'Find fossil collections (localities) by collection IDs, taxon, geologic time, place, formation, lithology, or environment. Each locality returns modern and reconstructed coordinates when recorded, age, strata, lithology, depositional environment, and a scoped occurrence-record count. Results page inline via limit/offset within the attempted batch. If remaining_collection_nos is present, finish the current pages, then pass those IDs as collection_no with the same filters and offset 0. Pass a single collection_no from a locality row to paleobiology_search_occurrences to see the recorded fauna.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    base_name: blankAsUnset(z.string().optional()).describe(
      'Clade-inclusive taxon filter — localities yielding this taxon or its descendants, e.g. "Dinosauria". Supply this or base_id, never both.',
    ),
    base_id: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        'Clade-inclusive taxon filter by PBDB taxon id — the accepted_no from paleobiology_get_taxon or an occurrence row. Same semantics as base_name, but unambiguous where a name is not (homonyms, synonyms, unresolved spellings). Supply this or base_name, never both.',
      ),
    collection_no: z
      .array(z.number().int().positive())
      .min(1)
      .max(COLLECTION_ID_INPUT_MAX)
      .optional()
      .describe(
        'Filter to 1–10,000 PBDB collection IDs, such as collection_no values from paleobiology_search_occurrences. The first 1,000 distinct IDs are attempted in input order, with other filters narrowing the results. Page that batch before submitting remaining_collection_nos.',
      ),
    interval: blankAsUnset(z.string().optional()).describe(
      'Named geologic interval bounding the age, e.g. "Maastrichtian". Takes precedence over max_ma and min_ma.',
    ),
    max_ma: z
      .number()
      .nonnegative()
      .optional()
      .describe(
        'Older age bound in millions of years ago. Ignored when interval is supplied. When paired with min_ma it must be strictly greater — max_ma is the deeper-time end of the window.',
      ),
    min_ma: z
      .number()
      .nonnegative()
      .optional()
      .describe(
        'Younger age bound in millions of years ago. Ignored when interval is supplied. When paired with max_ma it must be strictly smaller — min_ma is the nearer-to-present end of the window.',
      ),
    lngmin: z
      .number()
      .min(-180)
      .max(180)
      .optional()
      .describe(
        'Western edge of the bounding box, decimal degrees (−180…180). Longitude is a closed pair — supply lngmax with it or neither.',
      ),
    lngmax: z
      .number()
      .min(-180)
      .max(180)
      .optional()
      .describe(
        'Eastern edge of the bounding box, decimal degrees (−180…180). Longitude is a closed pair — supply lngmin with it or neither.',
      ),
    latmin: z
      .number()
      .min(-90)
      .max(90)
      .optional()
      .describe(
        'Southern edge of the bounding box, decimal degrees (−90…90). Valid on its own — a lone latitude edge filters as a half-plane.',
      ),
    latmax: z
      .number()
      .min(-90)
      .max(90)
      .optional()
      .describe(
        'Northern edge of the bounding box, decimal degrees (−90…90). Valid on its own — a lone latitude edge filters as a half-plane.',
      ),
    formation: blankAsUnset(z.string().optional()).describe(
      'Stored geologic formation name or PBDB list/wildcard expression, e.g. "Hell Creek"; passed unchanged, without stripping Formation, Group, or Member.',
    ),
    country: blankAsUnset(CountryFilterSchema.optional()).describe(
      'PBDB country/continent codes, comma-separated; ! excludes a list and ^ subtracts a code, e.g. NOA,^US.',
    ),
    state: blankAsUnset(z.string().optional()).describe(
      'State or province name as recorded by PBDB, e.g. "Texas". Pair with country to disambiguate; coverage may be incomplete.',
    ),
    county: blankAsUnset(z.string().optional()).describe(
      'County or other sub-state division name as recorded by PBDB, e.g. "Brewster". Pair with state and country to disambiguate; coverage may be incomplete.',
    ),
    lithology: blankAsUnset(z.string().optional()).describe(
      'Lithology (rock type) to filter by, e.g. "sandstone".',
    ),
    environment: blankAsUnset(z.enum(ENVIRONMENTS).optional()).describe(
      'Depositional environment: "marine", "terrestrial", or "freshwater" (lacustrine + fluvial). Omit for all.',
    ),
    limit: searchLimitSchema('localities'),
    offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe('Number of localities to skip — page with limit by advancing offset.'),
  }),
  output: z.object({
    collections: z.array(CollectionSchema).describe('Matching localities for this page.'),
    remaining_collection_nos: z
      .array(z.number().int().positive())
      .optional()
      .describe(
        'Unattempted distinct collection IDs in input order, identical across pages for the same batch. After its final page, use these as collection_no with the same filters and offset 0.',
      ),
  }),
  enrichment: {
    totalCount: z
      .number()
      .optional()
      .describe(
        'Total localities matching the filters upstream across all pages of the attempted batch.',
      ),
    truncated: z
      .boolean()
      .optional()
      .describe('True when localities remain past this page — advance offset for more.'),
    shown: z
      .number()
      .optional()
      .describe('Number of localities returned in this page (set when truncated).'),
    cap: z
      .number()
      .optional()
      .describe('The per-page limit that was applied (set when truncated).'),
    notice: z
      .string()
      .optional()
      .describe(
        'Applied filters and guidance when no locality matched, localities remain past this page, offset ran past the match set, or PBDB ignored a filter value.',
      ),
    attribution: z.string().describe('CC-BY data attribution for the Paleobiology Database.'),
  },
  enrichmentTrailer: {
    attribution: { label: 'Source' },
  },
  errors: [
    {
      reason: 'missing_filter',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'The call carried only pagination fields — no collection, taxon, time, place, formation, lithology, or environment filter.',
      recovery:
        'Provide at least one filter: collection_no, base_name or base_id, interval or max_ma/min_ma, a lng/lat bounding box, country, state, county, formation, lithology, or environment.',
    },
    {
      reason: 'conflicting_taxon_filter',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'Both base_name and base_id were supplied — PBDB accepts only one clade selector.',
      recovery:
        'Send base_id alone when the taxon id is already resolved, or base_name alone when working from a name — drop the other and retry.',
    },
    {
      reason: 'incomplete_bbox',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'Exactly one of lngmin/lngmax was supplied — a longitude box needs both edges.',
      recovery:
        'Supply the other longitude edge (lngmin AND lngmax) or drop the one you sent. A lone latmin or latmax is fine on its own.',
    },
    {
      reason: 'inverted_ma_range',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'min_ma was greater than or equal to max_ma — the age window is inverted or empty.',
      recovery:
        'Ages count backwards from the present: set max_ma to the older bound and min_ma to the younger one, so min_ma is strictly less than max_ma (e.g. max_ma 100, min_ma 66).',
    },
    {
      reason: 'pbdb_invalid_parameter',
      code: JsonRpcErrorCode.InvalidParams,
      thrownBy: 'service',
      when: 'PBDB refused a filter value it could not use, such as an unknown interval or lithology name — the message quotes its reason.',
      recovery:
        'Correct the value PBDB named in the message — confirm an interval name with paleobiology_list_intervals or a taxon name with paleobiology_get_taxon, and check a formation or lithology spelling — or replace that filter with another one (a max_ma/min_ma range for an interval, base_id for a taxon), then retry.',
    },
  ],

  async handler(input, ctx) {
    if (!hasCollectionFilter(input)) {
      throw ctx.fail(
        'missing_filter',
        'paleobiology_search_collections needs at least one filter (collection ID, taxon, geologic time, place, formation, lithology, or environment) — PBDB rejects an unfiltered collection query.',
      );
    }
    if (input.base_name != null && input.base_id != null) {
      throw ctx.fail(
        'conflicting_taxon_filter',
        `Got base_name "${input.base_name}" and base_id ${input.base_id} — PBDB accepts only one clade selector.`,
        { ...ctx.recoveryFor('conflicting_taxon_filter') },
      );
    }
    if ((input.lngmin == null) !== (input.lngmax == null)) {
      throw ctx.fail(
        'incomplete_bbox',
        `A longitude box needs both edges — got ${input.lngmin != null ? 'lngmin' : 'lngmax'} alone.`,
        { ...ctx.recoveryFor('incomplete_bbox') },
      );
    }
    if (input.max_ma != null && input.min_ma != null && input.min_ma >= input.max_ma) {
      throw ctx.fail(
        'inverted_ma_range',
        `min_ma (${input.min_ma}) must be strictly less than max_ma (${input.max_ma}).`,
        { ...ctx.recoveryFor('inverted_ma_range') },
      );
    }

    const pageLimit = resolveSearchLimit('paleobiology_search_collections', input.limit, ctx);
    const filter: CollectionFilter = {
      limit: pageLimit.limit,
      offset: input.offset,
    };
    if (input.base_name) filter.baseName = input.base_name;
    if (input.base_id != null) filter.baseId = input.base_id;
    const distinctCollectionNos = input.collection_no ? [...new Set(input.collection_no)] : [];
    const remainingCollectionNos = distinctCollectionNos.slice(COLLECTION_IDS_PER_BATCH);
    if (input.collection_no) {
      filter.collectionNos = distinctCollectionNos.slice(0, COLLECTION_IDS_PER_BATCH);
    }
    if (input.interval) filter.interval = input.interval;
    if (input.max_ma != null) filter.maxMa = input.max_ma;
    if (input.min_ma != null) filter.minMa = input.min_ma;
    if (input.lngmin != null) filter.lngmin = input.lngmin;
    if (input.lngmax != null) filter.lngmax = input.lngmax;
    if (input.latmin != null) filter.latmin = input.latmin;
    if (input.latmax != null) filter.latmax = input.latmax;
    if (input.formation) filter.formation = input.formation;
    if (input.country) filter.country = input.country;
    if (input.state) filter.state = input.state;
    if (input.county) filter.county = input.county;
    if (input.lithology) filter.lithology = input.lithology;
    if (input.environment) filter.environment = input.environment;

    const { collections, shown, total, offset, truncated, cap, warnings } =
      await getPbdbService().searchCollections(filter, ctx);
    ctx.enrich({ attribution: PBDB_ATTRIBUTION });
    ctx.log.info('Collection search', {
      shown,
      total,
      truncated,
      warnings: warnings?.length ?? 0,
    });
    ctx.enrich.total(total);

    // PBDB drops a filter value it does not recognize and answers 200 with the
    // rest of the query applied — for `lithology` that is the FULL unfiltered set.
    // Disclose it or the agent reads an unfiltered result as a match.
    const unknownIds = collectionWarnings(warnings, filter.collectionNos);
    const ignored = ignoredFilterNotice(unknownIds.warnings);
    const precedence = intervalPrecedenceNotice(input);
    const continuation =
      remainingCollectionNos.length > 0
        ? 'After paging this batch, pass remaining_collection_nos as collection_no with the same filters and offset 0.'
        : undefined;
    if (shown === 0) {
      // An empty page past the end of a non-empty match set is a paging mistake,
      // not a too-narrow filter — saying "widen the filters" would send the agent
      // to fix something that was never wrong.
      const pagedPastEnd = total > 0 && offset >= total;
      emitNotice(
        ctx,
        ignored,
        precedence,
        pagedPastEnd
          ? `Offset ${offset} is past the end of the ${total} matching localities. ` +
              `Lower offset to below ${total} — the filters themselves matched.`
          : `No localities matched the filters. Applied: ${Object.entries(input)
              .filter(
                ([key, value]) =>
                  !['limit', 'offset'].includes(key) &&
                  !(precedence && (key === 'max_ma' || key === 'min_ma')) &&
                  value !== undefined,
              )
              .map(([key, value]) => {
                if (key !== 'collection_no') return `${key}=${value}`;
                return unknownIds.count > UNKNOWN_ID_NOTICE_MAX
                  ? `collection_no (${filter.collectionNos?.length} attempted IDs)`
                  : `collection_no=${filter.collectionNos}`;
              })
              .join(', ')}. Widen or relax these filters.`,
        pageLimit.notice,
        continuation,
      );
    } else if (truncated) {
      // Page numbers come off the same offset the service derived `truncated` from;
      // the next offset counts every row delivered in this page.
      const first = offset + 1;
      const last = offset + shown;
      ctx.enrich.truncated({
        shown,
        cap,
        guidance: joinNotices(
          ignored,
          precedence,
          `Showing localities ${first}–${last} of ${total}.`,
          `Advance offset to ${last} for the next page.`,
          pageLimit.notice,
          continuation,
        ),
      });
    } else {
      emitNotice(ctx, ignored, precedence, pageLimit.notice, continuation);
    }

    const scope = filter.baseName != null || filter.baseId != null ? 'taxon_filter' : 'collection';
    return {
      collections: collections.map<z.infer<typeof CollectionSchema>>((row) =>
        row.n_occs == null ? row : { ...row, n_occs_scope: scope },
      ),
      ...(remainingCollectionNos.length > 0 && {
        remaining_collection_nos: remainingCollectionNos,
      }),
    };
  },

  format: (result) => {
    // An empty page renders as a neutral count: whether the offset ran past the
    // end or nothing matched is the notice's call, never this header's.
    const header = `**${result.collections.length} locality(ies)**`;
    const blocks = [header, ...result.collections.map(renderCollection)];
    if (result.remaining_collection_nos) {
      blocks.push(`**remaining_collection_nos:** ${result.remaining_collection_nos.join(', ')}`);
    }
    const text = blocks.join(BLOCK_SEPARATOR);
    return [{ type: 'text', text: text.trim() }];
  },
});

/** The blank line between the header and each locality block in `format()`. */
const BLOCK_SEPARATOR = '\n\n';

/** One locality as its `format()` markdown block. */
function renderCollection(c: z.infer<typeof CollectionSchema>): string {
  const lines = [`### ${oneLine(c.collection_name ?? `collection #${c.collection_no}`)}`];
  const occurrencesLabel =
    c.n_occs_scope === 'taxon_filter'
      ? 'occurrences matching taxon filter'
      : 'occurrences in locality';
  const identifiers = [`**collection_no:** ${c.collection_no}`];
  if (c.n_occs != null) identifiers.push(`**${occurrencesLabel}:** ${c.n_occs}`);
  if (c.n_occs_scope) identifiers.push(`**n_occs_scope:** ${c.n_occs_scope}`);
  lines.push(identifiers.join(' | '));
  const interval = oneLine(
    c.late_interval ? `${c.early_interval} – ${c.late_interval}` : (c.early_interval ?? ''),
  );
  const ma = c.max_ma != null && c.min_ma != null ? `${c.max_ma}–${c.min_ma} Ma` : 'age unknown';
  lines.push(`**age:** ${interval ? `${interval} (${ma})` : ma}`);
  const strata = [
    c.formation && `formation ${oneLine(c.formation)}`,
    c.geological_group && `group ${oneLine(c.geological_group)}`,
    c.member && `member ${oneLine(c.member)}`,
  ]
    .filter(Boolean)
    .join(', ');
  if (strata) lines.push(`**strata:** ${strata}`);
  if (c.lithology) lines.push(`**lithology:** ${oneLine(c.lithology)}`);
  if (c.secondary_lithology) {
    lines.push(`**secondary lithology:** ${escapeMarkdownInline(oneLine(c.secondary_lithology))}`);
  }
  if (c.environment) lines.push(`**environment:** ${oneLine(c.environment)}`);
  lines.push(
    `**modern coords:** ${c.lng != null && c.lat != null ? `${c.lat}, ${c.lng}` : 'unknown'}`,
  );
  if (c.paleolat != null && c.paleolng != null) {
    lines.push(
      `**paleo coords:** ${c.paleolat}, ${c.paleolng}${c.paleomodel ? ` [${oneLine(c.paleomodel)}]` : ''}`,
    );
  } else {
    if (c.paleolat != null) lines.push(`**paleolat:** ${c.paleolat}`);
    if (c.paleolng != null) lines.push(`**paleolng:** ${c.paleolng}`);
    if (c.paleomodel) lines.push(`**paleomodel:** ${oneLine(c.paleomodel)}`);
  }
  const place = [c.county, c.state, c.cc]
    .filter((part): part is string => Boolean(part))
    .map(oneLine)
    .join(', ');
  if (place) lines.push(`**locality:** ${place}`);
  if (c.reference_no != null) lines.push(`**reference_no:** ${c.reference_no}`);
  if (c.lithology_description) {
    const quote = c.lithology_description
      .replace(/\r\n?/g, '\n')
      .split('\n\n')
      .map((paragraph) =>
        escapeMarkdownInline(paragraph)
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n'),
      )
      .join('\n>\n');
    lines.push('', '**lithology description:**', '', quote);
  }
  return lines.join('\n');
}

/** Summarize explicit PBDB unknown-ID warnings in request order without treating filtered rows as unknown. */
function collectionWarnings(
  upstream: string[] | undefined,
  attempted: number[] | undefined,
): { warnings: string[] | undefined; count: number } {
  if (!upstream || !attempted) return { warnings: upstream, count: 0 };
  const unknown = new Set<number>();
  const warnings: string[] = [];
  for (const warning of upstream) {
    const id = /^Unknown collection '(\d+)'\.?$/.exec(warning)?.[1];
    if (id == null) warnings.push(warning);
    else unknown.add(Number(id));
  }
  const unknownIds = attempted.filter((id) => unknown.has(id));
  if (unknownIds.length > 0) {
    warnings.unshift(
      `Unknown collection IDs (${unknownIds.length} total): ${unknownIds.slice(0, UNKNOWN_ID_NOTICE_MAX).join(', ')}`,
    );
  }
  return { warnings, count: unknownIds.length };
}

/** True when the call carries at least one real search selector (not just pagination). */
function hasCollectionFilter(input: {
  base_name?: string | undefined;
  base_id?: number | undefined;
  collection_no?: number[] | undefined;
  interval?: string | undefined;
  max_ma?: number | undefined;
  min_ma?: number | undefined;
  lngmin?: number | undefined;
  lngmax?: number | undefined;
  latmin?: number | undefined;
  latmax?: number | undefined;
  formation?: string | undefined;
  country?: string | undefined;
  state?: string | undefined;
  county?: string | undefined;
  lithology?: string | undefined;
  environment?: string | undefined;
}): boolean {
  return (
    input.base_name != null ||
    input.base_id != null ||
    input.collection_no != null ||
    input.interval != null ||
    input.max_ma != null ||
    input.min_ma != null ||
    input.lngmin != null ||
    input.lngmax != null ||
    input.latmin != null ||
    input.latmax != null ||
    input.formation != null ||
    input.country != null ||
    input.state != null ||
    input.county != null ||
    input.lithology != null ||
    input.environment != null
  );
}
