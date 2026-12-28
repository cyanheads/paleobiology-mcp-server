/**
 * @fileoverview paleobiology_get_taxon — taxonomic record + fossil temporal range.
 * Resolves a name or taxon_no to matched and accepted identities, classification, parent,
 * immediate children, occurrence count, and first/last-appearance (FAD/LAD)
 * range. The name-resolution gateway the occurrence, diversity, and collection
 * searches depend on — its accepted_no is their `base_id`.
 * @module mcp-server/tools/definitions/get-taxon.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '@/mcp-server/tools/blank-as-unset.js';
import { markdownLiteral, oneLine } from '@/mcp-server/tools/one-line.js';
import { emitNotice, taxonPatternNotice } from '@/mcp-server/tools/pbdb-notices.js';
import {
  getPbdbService,
  isNotFoundError,
  TAXON_CHILDREN_PAGE_SIZE,
} from '@/services/pbdb/pbdb-service.js';
import type { Taxon, TaxonLookup } from '@/services/pbdb/types.js';
import { PBDB_ATTRIBUTION } from '@/services/pbdb/types.js';

/**
 * The higher-classification block PBDB's `class` show block yields. Exported so
 * occurrence rows declare the identical shape — both describe the same
 * service-layer `TaxonClassification`, and a second copy would drift.
 */
export const ClassificationSchema = z
  .object({
    phylum: z.string().optional().describe('Phylum, when classified.'),
    class: z.string().optional().describe('Class, when classified.'),
    order: z.string().optional().describe('Order, when classified.'),
    family: z.string().optional().describe('Family, when classified.'),
    genus: z.string().optional().describe('Genus, when classified.'),
  })
  .describe(
    'Higher classification of the taxon. Each level is present only when PBDB resolves it; unspecified-rank sentinels are omitted at every level.',
  );

const AppearanceSchema = z
  .object({
    max_ma: z.number().optional().describe('Older bound of the appearance window (Ma).'),
    min_ma: z.number().optional().describe('Younger bound of the appearance window (Ma).'),
    interval: z
      .string()
      .optional()
      .describe('Named geologic interval of this appearance, when known.'),
  })
  .describe('A first- or last-appearance window. Empty when PBDB has no dated occurrences.');

const ChildSchema = z
  .object({
    accepted_no: z
      .number()
      .int()
      .optional()
      .describe('Accepted taxon id, distinct from the matched child id when redirected.'),
    accepted_name: z.string().optional().describe('Accepted taxon name.'),
    accepted_rank: z.string().optional().describe('Rank of the accepted taxon.'),
    status: z
      .string()
      .optional()
      .describe('PBDB taxonomic status verbatim; a nomen dubium is not a synonym.'),
    taxon_no: z
      .number()
      .int()
      .describe('PBDB taxon id of the child — chain into paleobiology_get_taxon.'),
    name: z.string().optional().describe('Child taxon name.'),
    rank: z.string().optional().describe('Child taxon rank, e.g. "genus" or "subfamily".'),
    occurrence_count: z
      .number()
      .optional()
      .describe('Fossil occurrence count for the child, when reported.'),
    synonym_of: z
      .string()
      .optional()
      .describe('Present when this child is a synonym; names the accepted taxon it folds into.'),
  })
  .describe('An immediate child taxon stub.');

const TaxonOutputSchema = z.object({
  taxon_no: z
    .number()
    .int()
    .describe(
      'Matched PBDB taxon id; the name, rank, parent, count and range describe this record. Use accepted_no for accepted-clade searches.',
    ),
  accepted_name: z.string().describe('PBDB accepted name (may differ from the searched name).'),
  name: z.string().describe('Matched PBDB taxon name.'),
  authority: z.string().optional().describe('Authorship of the matched name as recorded by PBDB.'),
  common_name: z.string().optional().describe('Common name of the matched taxon, when supplied.'),
  type_collection_no: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Type locality of the matched taxon. Pass this ID to paleobiology_search_collections in the collection_no array, e.g. {"collection_no":[49005]}.',
    ),
  ecology: z
    .array(
      z
        .object({
          trait: z
            .string()
            .describe(
              'Ecological trait: environment, motility, life_habit, vision, diet, reproduction or ontogeny.',
            ),
          value: z.string().describe('Complete PBDB value for this trait.'),
          inherited_from: z
            .string()
            .optional()
            .describe(
              'Source taxon when PBDB names a basis different from the matched name. Omitted for direct or unknown sources.',
            ),
        })
        .describe('One ecological trait and its source.'),
    )
    .optional()
    .describe('Ecology reported for the matched taxon, when available.'),
  reference_no: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Reference PBDB used to enter the matched name, when reported. Pass to paleobiology_get_references.',
    ),
  accepted_no: z
    .number()
    .int()
    .describe(
      'Accepted PBDB taxon id; pass as base_id to occurrence, diversity or collection searches.',
    ),
  accepted_rank: z.string().describe('Rank of the accepted PBDB taxon.'),
  status: z
    .string()
    .optional()
    .describe('PBDB taxonomic status verbatim, when the name is not accepted.'),
  rank: z.string().describe('Taxonomic rank, e.g. "genus", "family", "order".'),
  parent_no: z
    .number()
    .int()
    .optional()
    .describe('PBDB taxon id of the immediate parent, when known.'),
  parent_name: z.string().optional().describe('Name of the immediate parent taxon, when known.'),
  classification: ClassificationSchema,
  homonyms: z
    .array(
      z
        .object({
          taxon_no: z
            .number()
            .int()
            .positive()
            .describe('Alternative matched ID to resolve with paleobiology_get_taxon.'),
          name: z.string().describe('Name of the alternative taxon.'),
          rank: z.string().describe('Rank of this match before any redirection.'),
          phylum: ClassificationSchema.shape.phylum,
          class: ClassificationSchema.shape.class,
          occurrence_count: z
            .number()
            .optional()
            .describe('Fossil occurrence count for this match, when reported.'),
        })
        .describe('A distinct alternative with its own rank and available classification.'),
    )
    .optional()
    .describe(
      'Other PBDB taxa matching an unqualified literal name. Resolve the intended taxon_no before using its accepted_no as base_id.',
    ),
  extant: z
    .boolean()
    .optional()
    .describe(
      'PBDB reports that the clade survives to the present when true and is extinct when false. Omitted when PBDB provides no status.',
    ),
  occurrence_count: z
    .number()
    .optional()
    .describe('Number of fossil occurrences recorded in PBDB, when reported.'),
  first_appearance: AppearanceSchema,
  last_appearance: AppearanceSchema,
  children: z
    .array(ChildSchema)
    .optional()
    .describe(
      `One page of immediate child taxa, at most ${TAXON_CHILDREN_PAGE_SIZE} — present only when show_children was true. A taxon with more children than that returns a page, not the full list; read children_truncated before treating it as complete.`,
    ),
  children_offset: z
    .number()
    .int()
    .optional()
    .describe(
      'Position in the child list this page started at (0 is the first child). Present only when show_children was true.',
    ),
  children_truncated: z
    .boolean()
    .optional()
    .describe(
      `True when more immediate children remain past this page — re-call with children_offset advanced by ${TAXON_CHILDREN_PAGE_SIZE} to read the next. False means this page runs to the end of the child list. Present only when show_children was true.`,
    ),
});

/** The shaped taxon contract both paleobiology_get_taxon and the taxon resource return. */
export type TaxonOutput = z.infer<typeof TaxonOutputSchema>;

/**
 * Shape a service-layer {@link Taxon} into the {@link TaxonOutputSchema} contract:
 * the FAD/LAD windows lifted to the top level, absent optional fields dropped.
 * The single source of taxon shaping for both paleobiology_get_taxon and the
 * paleobiology://taxon/{taxon_no} resource, so the two surfaces cannot drift.
 *
 * Matched name/rank and accepted id/name/rank are required outputs. A record
 * missing either identity is unusable; fail loud rather than fabricate it.
 */
export function shapeTaxon(taxon: Taxon): TaxonOutput {
  if (
    !taxon.accepted_name ||
    !taxon.rank ||
    !taxon.name ||
    taxon.accepted_no == null ||
    !taxon.accepted_rank
  ) {
    throw serviceUnavailable(
      `PBDB returned taxon ${taxon.taxon_no} without complete matched and accepted identities or ranks.`,
    );
  }
  const out: TaxonOutput = {
    taxon_no: taxon.taxon_no,
    accepted_name: taxon.accepted_name,
    name: taxon.name,
    accepted_no: taxon.accepted_no,
    accepted_rank: taxon.accepted_rank,
    rank: taxon.rank,
    classification: taxon.classification,
    first_appearance: taxon.range.first_appearance,
    last_appearance: taxon.range.last_appearance,
  };
  if (taxon.extant != null) out.extant = taxon.extant;
  if (taxon.authority) out.authority = taxon.authority;
  if (taxon.common_name) out.common_name = taxon.common_name;
  if (taxon.type_collection_no != null) out.type_collection_no = taxon.type_collection_no;
  if (taxon.ecology) out.ecology = taxon.ecology;
  if (taxon.homonyms) out.homonyms = taxon.homonyms;
  if (taxon.reference_no != null) out.reference_no = taxon.reference_no;
  if (taxon.parent_no != null) out.parent_no = taxon.parent_no;
  if (taxon.status) out.status = taxon.status;
  if (taxon.parent_name) out.parent_name = taxon.parent_name;
  if (taxon.occurrence_count != null) out.occurrence_count = taxon.occurrence_count;
  if (taxon.children) {
    out.children = taxon.children;
    // The child pull is a second upstream request whose page position and
    // truncation verdict have no home on the child rows themselves — they ride
    // the Taxon out of the service and get lifted to the top level here.
    out.children_offset = taxon.children_offset ?? 0;
    out.children_truncated = taxon.children_truncated ?? false;
  }
  return out;
}

export const getTaxonTool = tool('paleobiology_get_taxon', {
  title: 'paleobiology-mcp-server: get taxon record and fossil range',
  description:
    'Resolve a taxon by name (e.g. "Tyrannosaurus") or integer taxon_no. The matched name, rank, parent, authority, common name, type locality, ecology, occurrence count and first/last appearance range describe taxon_no when available. The accepted_no, accepted_name and accepted_rank identify PBDB\'s accepted taxon separately, and status carries its taxonomic opinion verbatim. Pass reference_no to paleobiology_get_references for the publication PBDB used to enter the matched name. Pass accepted_no as base_id to paleobiology_search_occurrences, paleobiology_get_diversity or paleobiology_search_collections for accepted-clade searches. Set show_children to page immediate child taxa with their own ranks and statuses.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    name: blankAsUnset(z.string().optional()).describe(
      'Taxon name to resolve, e.g. "Tyrannosaurus". Abbreviations (T., Tyr., Canis l.) and wildcards (., %, _) can select one of several matches. Unqualified literal names also check for homonyms. Qualify a name to narrow the match, e.g. "Plantae:Ficus". Provide this or taxon_no.',
    ),
    taxon_no: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        'PBDB taxon id from a prior get_taxon, or accepted_no on an occurrence row. Provide this or name, never both.',
      ),
    show_children: z
      .boolean()
      .default(false)
      .describe(
        `When true, include a page of the immediate child taxa of this taxon (at most ${TAXON_CHILDREN_PAGE_SIZE} per call — children_truncated says whether more remain).`,
      ),
    children_offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe(
        `Number of immediate children to skip before the returned page — used only when show_children is true. Advance it by ${TAXON_CHILDREN_PAGE_SIZE} while children_truncated is true to walk the whole child list.`,
      ),
  }),
  output: TaxonOutputSchema,
  enrichment: {
    notice: z
      .string()
      .optional()
      .describe(
        'Guidance on patterns, homonyms, an incomplete name check, the next children_offset or an offset past the last child.',
      ),
    attribution: z
      .string()
      .describe('Data source and license reported by the Paleobiology Database.'),
  },
  enrichmentTrailer: {
    attribution: { label: 'Source' },
  },
  errors: [
    {
      reason: 'time_limit_exceeded',
      code: JsonRpcErrorCode.Timeout,
      thrownBy: 'service',
      retryable: true,
      when: 'PBDB timed out while looking up the taxon or its children.',
      recovery: 'Retry the same lookup later when PBDB is responding.',
    },
    {
      reason: 'taxon_not_found',
      code: JsonRpcErrorCode.NotFound,
      // A name that resolves to nothing is an ordinary answer on a lookup tool, not
      // an incident — keep it out of the error stream operators alert on.
      severity: 'info',
      when: 'The name or taxon_no resolved to no PBDB taxon.',
      recovery:
        'If searching by name, check the spelling or try a higher rank (genus → family). If searching by taxon_no, re-run paleobiology_get_taxon by name to obtain a valid id.',
    },
    {
      reason: 'missing_selector',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'Neither name nor taxon_no was provided.',
      recovery: 'Provide either a taxon name or a positive integer taxon_no to identify the taxon.',
    },
    {
      reason: 'conflicting_selector',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'Both name and taxon_no were provided — the lookup takes exactly one selector.',
      recovery:
        'Send taxon_no alone when the id is already resolved, or name alone when working from a name — drop the other and retry.',
    },
  ],

  async handler(input, ctx) {
    if (input.name == null && input.taxon_no == null) {
      throw ctx.fail('missing_selector', 'Provide either a name or a taxon_no.');
    }
    // PBDB answers the pair with a 400 the service reads as not-found, so a
    // contradictory pair would surface as "no such taxon" — reject it here.
    if (input.name != null && input.taxon_no != null) {
      throw ctx.fail(
        'conflicting_selector',
        `Got name "${input.name}" and taxon_no ${input.taxon_no} — provide one selector, not both.`,
      );
    }

    const args: TaxonLookup = { showChildren: input.show_children };
    if (input.name) args.name = input.name;
    if (input.taxon_no != null) args.taxonNo = input.taxon_no;
    if (input.show_children) args.childrenOffset = input.children_offset;

    let taxon: Taxon;
    try {
      taxon = await getPbdbService().getTaxon(args, ctx);
    } catch (err) {
      // The service throws notFound (incl. PBDB's HTTP-200 errors[] case) — remap
      // to the typed contract reason so the recovery hint reaches the wire.
      if (isNotFoundError(err)) {
        throw ctx.fail(
          'taxon_not_found',
          input.name
            ? `No taxon matched "${input.name}".`
            : `No taxon with taxon_no ${input.taxon_no}.`,
          { ...ctx.recoveryFor('taxon_not_found') },
        );
      }
      throw err;
    }

    ctx.enrich({ attribution: PBDB_ATTRIBUTION });
    const out = shapeTaxon(taxon);
    ctx.log.info('Taxon resolved', {
      taxon_no: taxon.taxon_no,
      name: taxon.name,
      children: out.children?.length,
      children_offset: out.children_offset,
      children_truncated: out.children_truncated,
    });

    // A cut-off child list must never read as the complete one, and an empty page
    // past the end of a real child list is a paging mistake, not a childless taxon.
    let pageNotice: string | undefined;
    if (out.children) {
      const start = out.children_offset ?? 0;
      const last = start + out.children.length;
      if (out.children_truncated) {
        pageNotice = `Showing immediate children ${start + 1}–${last} of ${out.name}; more remain. Advance children_offset to ${last} for the next page.`;
      } else if (out.children.length === 0 && start > 0) {
        pageNotice = `No immediate children at children_offset ${start} — the child list of ${out.name} ends before it. Lower children_offset (0 starts at the first child).`;
      }
    }
    emitNotice(
      ctx,
      pageNotice,
      taxonPatternNotice(input.name, 'lookup'),
      taxon.homonymCheckIncomplete
        ? 'The PBDB homonym check was incomplete. Other matches may exist.'
        : undefined,
      out.homonyms
        ? 'Name searches can combine homonyms. Qualify the name (e.g. Plantae:Ficus) or call paleobiology_get_taxon with the intended taxon_no and pass its accepted_no as base_id for clade searches.'
        : undefined,
    );
    return out;
  },

  format: (result) => {
    const lines: string[] = [];
    lines.push(`## ${oneLine(result.name)}`);
    const meta = [
      `**taxon_no:** ${result.taxon_no}`,
      `**rank:** ${oneLine(result.rank)}`,
      `**extant:** ${result.extant == null ? 'unknown' : result.extant ? 'yes' : 'no (extinct)'}`,
    ];
    if (result.occurrence_count != null) meta.push(`**occurrences:** ${result.occurrence_count}`);
    lines.push(meta.join(' | '));
    if (result.reference_no != null) lines.push(`**reference_no:** ${result.reference_no}`);
    if (result.authority) lines.push(`**authority:** ${markdownLiteral(result.authority)}`);
    if (result.common_name) lines.push(`**common_name:** ${markdownLiteral(result.common_name)}`);
    if (result.type_collection_no != null) {
      lines.push(
        `**type_collection_no:** ${result.type_collection_no} — paleobiology_search_collections \`{"collection_no":[${result.type_collection_no}]}\``,
      );
    }
    for (const { trait, value, inherited_from } of result.ecology ?? []) {
      const source = inherited_from ? ` (inherited from ${markdownLiteral(inherited_from)})` : '';
      lines.push(`**${trait}:** ${markdownLiteral(value)}${source}`);
    }
    lines.push(
      `**accepted:** ${oneLine(result.accepted_name)} (#${result.accepted_no}, ${oneLine(result.accepted_rank)})`,
    );
    if (result.status) lines.push(`**status:** ${oneLine(result.status)}`);
    if (result.parent_name || result.parent_no != null) {
      lines.push(
        `**parent:** ${oneLine(result.parent_name ?? '')}${result.parent_no != null ? ` (#${result.parent_no})` : ''}`.trim(),
      );
    }

    const cls = fmtClassification(result.classification);
    if (cls) lines.push(`**classification:** ${cls}`);

    lines.push(`**first appearance:** ${fmtWindow(result.first_appearance)}`);
    lines.push(`**last appearance:** ${fmtWindow(result.last_appearance)}`);

    if (result.homonyms) {
      lines.push('', '**homonyms:**');
      for (const match of result.homonyms) {
        const details = [`taxon_no: ${match.taxon_no}`, oneLine(match.rank)];
        const classification = fmtClassification(match);
        if (classification) details.push(classification);
        if (match.occurrence_count != null) details.push(`${match.occurrence_count} occ`);
        lines.push(`- ${oneLine(match.name)} (${details.join(', ')})`);
      }
    }

    if (result.children && result.children.length > 0) {
      lines.push('', `**children (${result.children.length}):**`);
      for (const c of result.children) {
        const tail: string[] = [`#${c.taxon_no}`];
        if (c.rank) tail.push(oneLine(c.rank));
        if (c.occurrence_count != null) tail.push(`${c.occurrence_count} occ`);
        if (c.synonym_of) tail.push(`synonym of ${oneLine(c.synonym_of)}`);
        if (c.accepted_name) tail.push(`accepted: ${oneLine(c.accepted_name)}`);
        if (c.accepted_no != null) tail.push(`accepted_no: ${c.accepted_no}`);
        if (c.accepted_rank) tail.push(`accepted_rank: ${oneLine(c.accepted_rank)}`);
        if (c.status) tail.push(`status: ${oneLine(c.status)}`);
        lines.push(`- ${oneLine(c.name ?? `taxon #${c.taxon_no}`)} (${tail.join(', ')})`);
      }
    }
    // Rendered whenever either field is set — not nested under the child list, so a
    // truncated page and an empty past-the-end page both disclose in content[] too.
    if (result.children_offset != null || result.children_truncated != null) {
      const start = result.children_offset ?? 0;
      const last = start + (result.children?.length ?? 0);
      lines.push(
        '',
        result.children_truncated
          ? `**children page:** children_offset ${start}, through child ${last} — children_truncated: yes, more remain. Re-call with children_offset ${last}.`
          : `**children page:** children_offset ${start}, through child ${last} — children_truncated: no, this page reaches the end of the child list.`,
      );
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});

/**
 * Render a higher classification as `phylum: X › class: Y › …`, or '' when PBDB
 * resolved no level. Exported alongside {@link ClassificationSchema} so occurrence
 * rows render the identical string — the two surfaces describe the same block.
 */
export function fmtClassification(cls: z.infer<typeof ClassificationSchema> | undefined): string {
  if (!cls) return '';
  return (['phylum', 'class', 'order', 'family', 'genus'] as const)
    .flatMap((k) => {
      const name = cls[k];
      return name ? [`${k}: ${oneLine(name)}`] : [];
    })
    .join(' › ');
}

/** Render a FAD/LAD window, preserving unknowns. */
function fmtWindow(w: {
  max_ma?: number | undefined;
  min_ma?: number | undefined;
  interval?: string | undefined;
}): string {
  const ages = w.max_ma != null && w.min_ma != null ? `${w.max_ma}–${w.min_ma} Ma` : 'age unknown';
  return w.interval ? `${oneLine(w.interval)} (${ages})` : ages;
}
