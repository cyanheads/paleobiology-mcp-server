/**
 * @fileoverview paleobiology_search_occurrences — the flagship fossil-occurrence search.
 * Filters by clade, taxonomic name, or recorded name, geologic
 * interval (named or Ma range), geographic bounding box, and depositional
 * environment. Surfaces modern AND paleo coordinates, both temporal
 * representations, and the higher classification on every row. Pages inline via
 * limit/offset against PBDB's true match count; with DataCanvas on, a page that
 * has additional matches stages a bounded matching set for SQL.
 * @module mcp-server/tools/definitions/search-occurrences.tool
 */

import { type Context, tool, z } from '@cyanheads/mcp-ts-core';
import {
  assertValidIdentifier,
  CANVAS_IDENTIFIER_REGEX,
  CanvasIdSchema,
  type CanvasInstance,
  type ColumnType,
  type DataCanvas,
} from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset, blankAsUnsetOpaque } from '@/mcp-server/tools/blank-as-unset.js';
import { CountryInputSchema } from '@/mcp-server/tools/country-filter.js';
import {
  ClassificationSchema,
  fmtClassification,
} from '@/mcp-server/tools/definitions/get-taxon.tool.js';
import {
  baseNameSchema,
  CollectionNameFilterSchema,
  EnvironmentFilterSchema,
  FormationFilterSchema,
  hasSearchFilter,
  IntervalFilterSchema,
  LithologyFilterSchema,
  occurrenceSelection,
  type SearchInput,
  selectionModifiers,
  selectionNotice,
} from '@/mcp-server/tools/occurrence-selection.js';
import { markdownLiteral, oneLine } from '@/mcp-server/tools/one-line.js';
import { resolveSearchLimit, searchLimitSchema } from '@/mcp-server/tools/paging.js';
import {
  emitNotice,
  ignoredFilterNotice,
  intervalPrecedenceNotice,
  joinNotices,
  normalizedSelectorNotice,
} from '@/mcp-server/tools/pbdb-notices.js';
import { getCanvas } from '@/services/canvas-accessor.js';
import { getPbdbService, MAX_STAGED_OCCURRENCES } from '@/services/pbdb/pbdb-service.js';
import type { Occurrence, OccurrenceFilter, OccurrenceSearch } from '@/services/pbdb/types.js';
import { PBDB_ATTRIBUTION, PBDB_DEADLINE_MS } from '@/services/pbdb/types.js';

// An omitted limit retains the whole-set staging threshold independently of inline page size.
const DEFAULT_STAGING_THRESHOLD = 100;
const TIMEOUT_RECOVERY = 'Narrow the search by interval, region or a lower-rank clade.';

/** A deadline during retry backoff rejects with the signal reason instead of a fetch error. */
function acquisitionTimedOut(err: unknown, signal: AbortSignal): boolean {
  return (
    (signal.aborted && err === signal.reason) ||
    (err instanceof McpError && err.code === JsonRpcErrorCode.Timeout)
  );
}

/** Stable types preserve fractions and columns absent from the inline preview. */
const OCCURRENCE_COLUMN_TYPES = {
  occurrence_no: 'BIGINT',
  collection_no: 'BIGINT',
  identified_name: 'VARCHAR',
  identified_rank: 'VARCHAR',
  reid_no: 'BIGINT',
  name_status: 'VARCHAR',
  time_bins: 'VARCHAR',
  lithology: 'VARCHAR',
  secondary_lithology: 'VARCHAR',
  environment: 'VARCHAR',
  accepted_name: 'VARCHAR',
  accepted_rank: 'VARCHAR',
  accepted_no: 'BIGINT',
  early_interval: 'VARCHAR',
  late_interval: 'VARCHAR',
  max_ma: 'DOUBLE',
  min_ma: 'DOUBLE',
  lng: 'DOUBLE',
  lat: 'DOUBLE',
  paleolng: 'DOUBLE',
  paleolat: 'DOUBLE',
  paleomodel: 'VARCHAR',
  geoplate: 'VARCHAR',
  formation: 'VARCHAR',
  geological_group: 'VARCHAR',
  member: 'VARCHAR',
  cc: 'VARCHAR',
  state: 'VARCHAR',
  county: 'VARCHAR',
  classification: 'JSON',
  reference_no: 'BIGINT',
  abund_value: 'VARCHAR',
  abund_unit: 'VARCHAR',
} satisfies Record<keyof Occurrence, ColumnType>;

const OCCURRENCE_CANVAS_SCHEMA = Object.entries(OCCURRENCE_COLUMN_TYPES).map(([name, type]) => ({
  name,
  type,
  nullable: name !== 'occurrence_no',
}));

const OccurrenceSchema = z
  .object({
    occurrence_no: z
      .number()
      .int()
      .describe(
        'PBDB occurrence id — read the full record via the paleobiology://occurrence/{occurrence_no} resource.',
      ),
    collection_no: z
      .number()
      .int()
      .optional()
      .describe(
        'PBDB locality ID. Pass it in the collection_no array on paleobiology_search_collections for locality context.',
      ),
    abund_value: z
      .string()
      .optional()
      .describe('Recorded abundance as text, including counts, percentages, ranks and categories.'),
    abund_unit: z
      .string()
      .optional()
      .describe(
        'Recorded abundance unit, e.g. specimens, %-volume, rank or category. Compare values only within a unit.',
      ),
    identified_name: z.string().optional().describe('Selected identification, latest by default.'),
    reid_no: z
      .number()
      .int()
      .optional()
      .describe('PBDB reidentification ID when the selected record is a reidentification.'),
    name_status: z
      .string()
      .optional()
      .describe(
        'PBDB’s explanation of how the selected identification relates to the accepted name.',
      ),
    time_bins: z
      .string()
      .optional()
      .describe(
        'Stages assigned by PBDB within the requested time window, comma-separated under overlap. Omitted when unassigned.',
      ),
    lithology: z.string().optional().describe('First rock type recorded at the locality.'),
    secondary_lithology: z
      .string()
      .optional()
      .describe('Second rock type, which can match the lithology filter independently.'),
    environment: z
      .string()
      .optional()
      .describe('Depositional setting as recorded, more specific than the filter category.'),
    identified_rank: z.string().optional().describe('Rank of the identified name.'),
    accepted_name: z
      .string()
      .optional()
      .describe('PBDB accepted name (may differ from the identification under synonymy).'),
    accepted_rank: z.string().optional().describe('Rank of the accepted name.'),
    accepted_no: z
      .number()
      .int()
      .optional()
      .describe('PBDB taxon id of the accepted name — chain into paleobiology_get_taxon.'),
    early_interval: z
      .string()
      .optional()
      .describe('Named geologic interval of the older age bound, e.g. "Late Maastrichtian".'),
    late_interval: z
      .string()
      .optional()
      .describe(
        'Named interval of the younger bound — present only when the age spans two intervals.',
      ),
    max_ma: z.number().optional().describe('Older age bound in millions of years ago.'),
    min_ma: z.number().optional().describe('Younger age bound in millions of years ago.'),
    lng: z
      .number()
      .optional()
      .describe('MODERN longitude — where the rock sits today. Not where the organism lived.'),
    lat: z
      .number()
      .optional()
      .describe('MODERN latitude — where the rock sits today. Not where the organism lived.'),
    paleolng: z
      .number()
      .optional()
      .describe(
        'PALEO longitude — where the landmass sat at deposition. Omitted when PBDB has no reconstruction.',
      ),
    paleolat: z
      .number()
      .optional()
      .describe(
        'PALEO latitude — where the landmass sat at deposition. Omitted when PBDB has no reconstruction.',
      ),
    paleomodel: z
      .string()
      .optional()
      .describe(
        'Plate-tectonic model used for the paleo-coordinates (e.g. "gplates"). They are model-dependent.',
      ),
    geoplate: z
      .string()
      .optional()
      .describe('Tectonic plate id under the paleo-model, when reported.'),
    formation: z.string().optional().describe('Geologic formation, when recorded.'),
    geological_group: z.string().optional().describe('Geologic group, when recorded.'),
    member: z.string().optional().describe('Geologic member, when recorded.'),
    cc: z
      .string()
      .optional()
      .describe('PBDB locality code (country, including UK, or ocean O1–O7), when known.'),
    state: z.string().optional().describe('State/province of the modern locality, when known.'),
    county: z.string().optional().describe('County of the modern locality, when known.'),
    classification: ClassificationSchema.optional().describe(
      'Higher classification of the accepted name (phylum → genus) — group rows by family or order without a per-row paleobiology_get_taxon call. Each level is present only when PBDB resolves it; omitted entirely when PBDB resolves none.',
    ),
    reference_no: z
      .number()
      .int()
      .optional()
      .describe(
        'Publication for the selected identification. Filter occurrence searches by this reference_no or resolve it with paleobiology_get_references.',
      ),
  })
  .describe(
    'A single fossil occurrence with modern and paleo coordinates, age, strata, classification and recorded abundance when available.',
  );

const SearchOccurrencesOutputSchema = z.object({
  occurrences: z
    .array(OccurrenceSchema)
    .describe(
      'Every occurrence in the requested page, subject to the configured page cap. When spilled is true, the canvas holds the bounded matching set independently of this page; the notice states whether staging covers every match.',
    ),
  spilled: z
    .boolean()
    .describe(
      'True when the first page had additional matches and the bounded matching set was written to the canvas.',
    ),
  canvas_id: z
    .string()
    .optional()
    .describe(
      'Canvas id holding the staged occurrence set — pass it to paleobiology_dataframe_describe for columns, then paleobiology_dataframe_query for SQL. Present only when spilled is true; complete pages and later offsets stage nothing.',
    ),
  table_name: z
    .string()
    .optional()
    .describe(
      'Canvas table holding the staged occurrence set — the FROM target in paleobiology_dataframe_query SQL, and the table paleobiology_dataframe_describe reports columns for. Present only when spilled is true.',
    ),
  row_count: z
    .number()
    .describe(
      'Rows staged on the canvas when spilled (at most 50,000); otherwise occurrences returned inline. Compare against totalCount for full-match coverage.',
    ),
});

/** Inferred output type — the loose shape (optionals carry `| undefined`) the format() helpers read. */
type OccurrenceRow = z.infer<typeof OccurrenceSchema>;

export const searchOccurrencesTool = tool('paleobiology_search_occurrences', {
  title: 'paleobiology-mcp-server: search fossil occurrences',
  description: `Search fossil occurrences by clade (base_name or base_id), taxonomic name with synonyms (taxon_name), recorded-name pattern (match_name), interval or max_ma/min_ma, modern geographic bounds, country, state, county, formation, lithology, environment, collection_no, collection_name, or reference_no. Select latest identifications (default) or set identification to "original" for the initial name and publication. At least one filter is required. Formation matches PBDB stored names and preserves list/wildcard syntax; suffixes are not removed. Resolve uncertain taxon names with paleobiology_get_taxon. Rows carry modern lng/lat, reconstructed paleolng/paleolat, age, stage assignments, strata, lithology, depositional setting, classification, recorded abundance (abund_value and abund_unit when available), and source reference_no; keep the coordinate systems distinct. Every served page row is returned, with total matches and the offset that continues the page. With an explicit limit, a first page qualifies for SQL staging when more matches remain. With limit omitted, staging requires more than ${DEFAULT_STAGING_THRESHOLD} matches (or the deployment page cap if lower). When this deployment has DataCanvas enabled, a qualifying first page stages up to 50,000 occurrences on a canvas: use paleobiology_dataframe_describe for columns, then paleobiology_dataframe_query for SQL over the staged set. Use different table_name values with the same canvas_id to compare results until dropped or expired. The notice distinguishes complete from partial coverage. Later offsets and complete pages stage nothing and leave any supplied canvas untouched.`,
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    base_name: baseNameSchema(
      'Supply at most one of base_name, base_id, taxon_name, and match_name.',
    ),
    base_id: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        'Clade-inclusive taxon filter by PBDB taxon id — the accepted_no from paleobiology_get_taxon or an occurrence row. Supply at most one of base_name, base_id, taxon_name, and match_name.',
      ),
    taxon_name: blankAsUnset(z.string().optional()).describe(
      'Taxonomic name filter including synonyms, without expanding to descendants. Accepts comma-separated names. Abbreviations (T., Tyr., Canis l.) and wildcards (., %, _) act as patterns. PBDB can combine homonyms. Qualify the name to narrow the match, e.g. "Plantae:Ficus". Supply at most one of base_name, base_id, taxon_name, and match_name.',
    ),
    match_name: blankAsUnset(z.string().optional()).describe(
      'Match recorded names by spelling without expanding synonyms. PBDB combines all matches for comma-separated patterns, including abbreviations (T., Tyr., Canis l.) and the wildcards ., % and _. Searches latest identifications by default. Set identification to "original" for historical spellings. Supply at most one of base_name, base_id, taxon_name, and match_name.',
    ),
    identification: blankAsUnset(z.enum(['latest', 'original']).default('latest')).describe(
      'Select the latest identification or the original one, including its name and publication. Requires a separate search filter.',
    ),
    lithology: LithologyFilterSchema,
    collection_no: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        'Restrict to one collection (locality) by its PBDB collection_no — the fauna found together at that site. Take the id from a paleobiology_search_collections row to drill from a locality into its occurrences.',
      ),
    ...selectionModifiers,
    timerule: selectionModifiers.timerule.describe(
      'Controls stage assignments even without a time window, and which occurrences fall inside a requested window. "major" (default) requires more than half of the age range, "contain" the entire range and "overlap" any positive overlap.',
    ),
    interval: IntervalFilterSchema,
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
    environment: EnvironmentFilterSchema,
    collection_name: CollectionNameFilterSchema,
    reference_no: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        'Filter by the publication ID of the selected identification (latest by default, original when requested). The locality may cite a different primary reference.',
      ),
    formation: FormationFilterSchema,
    country: CountryInputSchema,
    state: blankAsUnset(z.string().optional()).describe(
      'State or province name as recorded by PBDB, e.g. "Texas". Pair with country to disambiguate; coverage may be incomplete.',
    ),
    county: blankAsUnset(z.string().optional()).describe(
      'County or other sub-state division name as recorded by PBDB, e.g. "Brewster". Pair with state and country to disambiguate; coverage may be incomplete.',
    ),
    limit: searchLimitSchema('occurrences'),
    offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe(
        'Number of matching occurrences to skip before this page — page with limit by advancing offset. The response notice names the exact offset that reaches the next page.',
      ),
    canvas_id: blankAsUnsetOpaque(CanvasIdSchema.optional()).describe(
      'Reuse a canvas from a prior call. Staging a first page atomically replaces only the target table with a bounded matching set, without appending. Later offsets and complete pages leave the canvas untouched. Supply an explicit limit below the match count to stage sooner. Omit the id to start fresh.',
    ),
    table_name: blankAsUnsetOpaque(z.string().regex(CANVAS_IDENTIFIER_REGEX).optional()).describe(
      'SQL table name for staged occurrences. Use letters, digits and underscores, starting with a letter or underscore, up to 63 characters. Avoid reserved words. Defaults to occurrences_<canvas_id> with hyphens replaced by underscores. Reusing a name replaces only that table, ignoring case.',
    ),
  }),
  output: SearchOccurrencesOutputSchema,
  enrichment: {
    totalCount: z
      .number()
      .describe(
        'Total occurrences matching the filters upstream — the number this call was drawn from, which may exceed the staged set.',
      ),
    notice: z
      .string()
      .optional()
      .describe(
        'Applied filters and substitutions, taxon patterns, PBDB warnings, empty or past-end guidance, page continuation, identification mode, stage assignment rule, staging coverage and availability.',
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
      reason: 'missing_filter',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'No taxon, time window, place, environment, lithology, formation, reference or collection selector was supplied. Pagination, preservation, identification, id_quality and timerule alone do not select records.',
      recovery:
        'Provide at least one filter: base_name, base_id, taxon_name, match_name, interval or max_ma/min_ma, a lng/lat bounding box, country, state, county, formation, lithology, environment, collection_no, collection_name, or reference_no.',
    },
    {
      reason: 'conflicting_taxon_filter',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'More than one of base_name, base_id, taxon_name, and match_name was supplied.',
      recovery:
        'Send base_id alone or base_name alone for a clade, taxon_name for taxonomic matching with synonyms, or match_name for recorded-name patterns. Drop the other taxon selectors and retry.',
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
      when: 'PBDB refused a filter value it could not use, such as an unknown interval name — the message quotes its reason.',
      recovery:
        'Correct the value PBDB named in the message — confirm an interval name with paleobiology_list_intervals or a taxon name with paleobiology_get_taxon — or replace that filter with another one (a max_ma/min_ma range for an interval, base_id for a taxon), then retry.',
    },
    {
      reason: 'time_limit_exceeded',
      code: JsonRpcErrorCode.Timeout,
      retryable: false,
      when: 'PBDB timed out while fetching the requested occurrence page.',
      recovery: TIMEOUT_RECOVERY,
    },
    {
      reason: 'canvas_capacity_exhausted',
      code: JsonRpcErrorCode.RateLimited,
      retryable: true,
      when: 'A first page qualifies for staging and no canvas_id was passed, but every canvas slot open to this caller is already taken.',
      recovery:
        'Pass a canvas_id you already hold, choosing a distinct table_name to keep prior results, or narrow the matching set until it fits in the requested page.',
    },
  ],

  async handler(input, ctx) {
    if (input.table_name !== undefined) assertValidIdentifier(input.table_name, 'table');
    if (!hasSearchFilter(input)) {
      throw ctx.fail(
        'missing_filter',
        'paleobiology_search_occurrences needs at least one filter (taxon, geologic time, place, environment, formation, lithology, collection_no, collection_name, or reference_no) — PBDB rejects an unfiltered occurrence query.',
      );
    }
    const taxonSelectors = (['base_name', 'base_id', 'taxon_name', 'match_name'] as const).filter(
      (key) => input[key] != null,
    );
    if (taxonSelectors.length > 1) {
      throw ctx.fail(
        'conflicting_taxon_filter',
        `Received multiple taxon selectors: ${taxonSelectors.join(', ')}.`,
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

    const pageLimit = resolveSearchLimit('paleobiology_search_occurrences', input.limit, ctx);
    const filter: OccurrenceFilter = {
      ...occurrenceSelection(input, ctx),
      limit: pageLimit.limit,
      offset: input.offset,
    };
    if (input.taxon_name) filter.taxonName = input.taxon_name;
    if (input.identification === 'original') filter.identification = input.identification;
    if (input.match_name) filter.matchName = input.match_name;
    if (input.collection_no != null) filter.collectionNo = input.collection_no;
    if (input.reference_no != null) filter.referenceNo = input.reference_no;

    ctx.enrich({ attribution: PBDB_ATTRIBUTION });

    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(PBDB_DEADLINE_MS)]);
    const boundedCtx = Object.assign(Object.create(Object.getPrototypeOf(ctx)), ctx, {
      signal,
    }) as Context;
    let page: OccurrenceSearch;
    try {
      page = await getPbdbService().searchOccurrences(filter, boundedCtx);
    } catch (err) {
      if (ctx.signal.aborted || !acquisitionTimedOut(err, signal)) throw err;
      throw ctx.fail('time_limit_exceeded', undefined, ctx.recoveryFor('time_limit_exceeded'), {
        cause: err,
      });
    }
    const { rows, meta } = page;
    const total = meta.recordsFound;
    ctx.enrich.total(total);
    const selection = (warnings = meta.warnings) =>
      joinNotices(
        ignoredFilterNotice(warnings),
        normalizedSelectorNotice(input, filter),
        intervalPrecedenceNotice(input),
        selectionNotice(filter, 'occurrences', total),
        input.identification === 'original' ? 'identification=original.' : undefined,
        total === 0 && input.match_name && input.identification === 'latest'
          ? 'For historical spellings, retry match_name with identification="original".'
          : undefined,
      );
    const inlineNotice = (...parts: (string | undefined)[]) =>
      emitNotice(
        ctx,
        selection(),
        ...parts,
        input.table_name ? `This call did not stage table "${input.table_name}".` : undefined,
      );

    if (rows.length === 0) {
      inlineNotice(emptyPageNotice(input, total), pageLimit.notice);
      return { occurrences: [], spilled: false, row_count: 0 };
    }

    const shown = rows.length;
    const canvas = getCanvas();
    const continuation = nextPageNotice({ offset: input.offset, shown, total, ...pageLimit });
    const fitsDefaultStagingThreshold =
      input.limit === undefined && total <= Math.min(DEFAULT_STAGING_THRESHOLD, pageLimit.maximum);

    if (!canvas || input.offset !== 0 || rows.length >= total || fitsDefaultStagingThreshold) {
      // Only a page that qualifies for staging touches a supplied canvas.
      inlineNotice(continuation, pageLimit.notice);
      ctx.log.info('Occurrence search', {
        shown,
        pulled: rows.length,
        offset: input.offset,
        total,
      });
      return { occurrences: rows, spilled: false, row_count: shown };
    }

    /**
     * Acquire only after confirming overflow to avoid holding an unused slot.
     * Suggest reusing a canvas or narrowing the search at capacity. Dropping a
     * table frees memory but leaves the slot occupied.
     */
    const instance = await canvas.acquire(input.canvas_id, boundedCtx).catch((err: unknown) => {
      if (err instanceof McpError && err.data?.reason === 'canvas_capacity_exhausted') {
        throw ctx.fail(
          'canvas_capacity_exhausted',
          'No canvas slot is free to stage the matching occurrences: the active canvas cap is reached.',
          undefined,
          { cause: err },
        );
      }
      throw err;
    });
    let set: OccurrenceSearch;
    try {
      set = await getPbdbService().searchOccurrenceSet(filter, boundedCtx);
    } catch (err) {
      const timedOut = acquisitionTimedOut(err, signal);
      await cleanupFreshCanvas(canvas, instance, ctx);
      ctx.signal.throwIfAborted();
      if (
        !timedOut &&
        (!(err instanceof McpError) ||
          ![JsonRpcErrorCode.ServiceUnavailable, JsonRpcErrorCode.RateLimited].includes(err.code))
      )
        throw err;
      inlineNotice(
        continuation,
        pageLimit.notice,
        timedOut
          ? `PBDB timed out while fetching the matching set for SQL. This response still contains the requested page. ${TIMEOUT_RECOVERY}`
          : 'The matching set could not be acquired for SQL because PBDB is temporarily unavailable; this response still contains the requested page. Retry this first page to stage the set.',
      );
      return { occurrences: rows, spilled: false, row_count: rows.length };
    }
    const { tableName, stagedCount } = await stageOccurrences(
      canvas,
      instance,
      set.rows,
      boundedCtx,
      input.table_name,
    );
    const stagedTotal = set.meta.recordsFound;
    ctx.enrich.total(stagedTotal);
    emitNotice(
      ctx,
      selection([...new Set([...(meta.warnings ?? []), ...(set.meta.warnings ?? [])])]),
      `Staged ${stagedCount} matching occurrences on canvas ${instance.canvasId} as table "${tableName}" — ${shown} rendered inline; call paleobiology_dataframe_describe for the table and column names, then paleobiology_dataframe_query to analyze the full staged set with SQL (e.g. count by interval, group by formation).`,
      stagedCount < stagedTotal
        ? `This table contains ${stagedCount} of ${stagedTotal} matching occurrences, bounded at ${MAX_STAGED_OCCURRENCES}; it is a partial set. Narrow the filters for complete-set SQL.`
        : `The table contains all ${stagedCount} matching occurrences.`,
      // Inline paging retains the page request's snapshot and counts only its rows.
      continuation,
      pageLimit.notice,
    );
    ctx.log.info('Occurrence search', {
      preview: shown,
      staged: stagedCount,
      offset: input.offset,
      total,
      canvas_id: instance.canvasId,
    });
    return {
      occurrences: rows,
      spilled: true,
      canvas_id: instance.canvasId,
      table_name: tableName,
      row_count: stagedCount,
    };
  },

  format: (result) => {
    const header = result.spilled
      ? `**${result.row_count} occurrence(s)** staged on canvas \`${result.canvas_id ?? ''}\` as table \`${result.table_name ?? ''}\` (spilled: yes); preview below. The notice names the rows this page covers and the offset that reaches the next page.`
      : `**${result.occurrences.length} occurrence(s)** (spilled: no).`;
    if (result.occurrences.length === 0) {
      return [{ type: 'text', text: header }];
    }
    const text = [header, ...result.occurrences.map(renderOccurrence)].join(BLOCK_SEPARATOR);
    return [{ type: 'text', text: text.trim() }];
  },
});

/** The blank line between the header and each occurrence block in `format()`. */
const BLOCK_SEPARATOR = '\n\n';

/** One occurrence as its `format()` markdown block. */
function renderOccurrence(o: OccurrenceRow): string {
  const heading = o.accepted_name ?? o.identified_name ?? `occurrence #${o.occurrence_no}`;
  const lines = [
    `### ${markdownLiteral(heading)}${o.accepted_rank ? ` (${oneLine(o.accepted_rank)})` : ''}`,
  ];
  const idLine = [`**occurrence_no:** ${o.occurrence_no}`];
  if (o.collection_no != null) idLine.push(`**collection_no:** ${o.collection_no}`);
  if (o.accepted_no != null) idLine.push(`**accepted_no:** ${o.accepted_no}`);
  if (o.reid_no != null) idLine.push(`**reid_no:** ${o.reid_no}`);
  lines.push(idLine.join(' | '));
  if (o.abund_value || o.abund_unit) {
    const value = o.abund_value ? oneLine(o.abund_value) : 'unit';
    lines.push(`**abundance:** ${value}${o.abund_unit ? ` ${oneLine(o.abund_unit)}` : ''}`);
  }
  if (o.identified_name && o.identified_name !== o.accepted_name) {
    lines.push(
      `**identified as:** ${markdownLiteral(o.identified_name)}${o.identified_rank ? ` (${oneLine(o.identified_rank)})` : ''}`,
    );
  }
  if (o.name_status) lines.push(`**name status:** ${markdownLiteral(o.name_status)}`);
  lines.push(`**age:** ${fmtAge(o)}`);
  if (o.time_bins) lines.push(`**time bins:** ${markdownLiteral(o.time_bins)}`);
  lines.push(`**modern coords:** ${fmtCoords(o.lng, o.lat)}`);
  lines.push(
    `**paleo coords:** ${fmtPaleo(o)}${o.geoplate ? ` · plate ${oneLine(o.geoplate)}` : ''}`,
  );
  const geo = [
    o.formation && `formation ${oneLine(o.formation)}`,
    o.geological_group && `group ${oneLine(o.geological_group)}`,
    o.member && `member ${oneLine(o.member)}`,
  ]
    .filter(Boolean)
    .join(', ');
  if (geo) lines.push(`**strata:** ${geo}`);
  if (o.lithology) lines.push(`**lithology:** ${markdownLiteral(o.lithology)}`);
  if (o.secondary_lithology)
    lines.push(`**secondary lithology:** ${markdownLiteral(o.secondary_lithology)}`);
  if (o.environment) lines.push(`**environment:** ${markdownLiteral(o.environment)}`);
  const place = [o.county, o.state, o.cc]
    .filter((part): part is string => Boolean(part))
    .map(oneLine)
    .join(', ');
  if (place) lines.push(`**locality:** ${place}`);
  const cls = fmtClassification(o.classification);
  if (cls) lines.push(`**classification:** ${cls}`);
  if (o.reference_no != null) lines.push(`**reference_no:** ${o.reference_no}`);
  return lines.join('\n');
}

/**
 * Register the bounded matching set atomically. The provider rolls back a failed
 * replacement to the old table; only a canvas minted by this call needs cleanup.
 */
async function stageOccurrences(
  canvas: DataCanvas,
  instance: CanvasInstance,
  rows: Occurrence[],
  ctx: Context,
  requestedName?: string,
): Promise<{ tableName: string; stagedCount: number }> {
  // The canvas id uses nanoid's URL-safe alphabet, which includes "-" — invalid
  // in an unquoted SQL identifier (the canvas rejects it). Map non-identifier
  // chars to "_" so the table name is always a legal identifier.
  const tableName =
    requestedName ?? `occurrences_${instance.canvasId.replace(/[^A-Za-z0-9_]/g, '_')}`;
  try {
    const handle = await instance.registerTable(tableName, rows, {
      schema: OCCURRENCE_CANVAS_SCHEMA,
      signal: ctx.signal,
    });
    return { tableName: handle.tableName, stagedCount: handle.rowCount };
  } catch (err) {
    await cleanupFreshCanvas(canvas, instance, ctx);
    throw err;
  }
}

/** Cleanup never replaces the acquisition, conversion, or cancellation failure. */
async function cleanupFreshCanvas(
  canvas: DataCanvas,
  instance: CanvasInstance,
  ctx: Context,
): Promise<void> {
  if (instance.isNew)
    await canvas.drop(instance.canvasId, ctx).catch((error: unknown) =>
      ctx.log.warning('Could not remove a failed occurrence staging', {
        canvas_id: instance.canvasId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
}

/**
 * Page-position guidance, or `undefined` when this page reached the end of the
 * match set. `shown` counts only the delivered inline rows; the next offset is
 * `offset + shown`, independent of staging. The limit can rise to the effective
 * page maximum if the caller requested a smaller page.
 */
function nextPageNotice(page: {
  offset: number;
  shown: number;
  total: number;
  limit: number;
  maximum: number;
}): string | undefined {
  const { offset, shown, total, limit, maximum } = page;
  const last = offset + shown;
  if (shown === 0 || last >= total) return;
  const parts = [`Showing occurrences ${offset + 1}–${last} of ${total}.`];
  parts.push(`Advance offset to ${last} for the next page.`);
  if (limit < maximum) {
    parts.push(`Or raise limit (max ${maximum}) to pull more per page.`);
  }
  return parts.join(' ');
}

/**
 * The notice for a page that came back empty. Paging past the end of a non-empty
 * match set is a paging mistake, not a too-narrow filter — telling the agent to
 * widen its filters would send it to fix something that was never wrong.
 */
function emptyPageNotice(input: SearchInput & { offset: number }, total: number): string {
  if (total > 0 && input.offset >= total) {
    return (
      `Offset ${input.offset} is past the end of the ${total} matching occurrences. ` +
      `Lower offset to below ${total}.`
    );
  }
  return emptyNotice(input);
}

/** Build an empty-result notice echoing the filters. */
function emptyNotice(input: SearchInput): string {
  const selectors = Object.entries(input)
    .filter(
      ([key, value]) =>
        !['limit', 'offset', 'canvas_id', 'table_name', 'timerule', 'identification'].includes(
          key,
        ) &&
        !(input.interval && (key === 'max_ma' || key === 'min_ma')) &&
        value !== undefined,
    )
    .map(([key, value]) => `${key}=${value}`)
    .join(', ');
  return `No occurrences matched ${selectors}. Verify the taxon with paleobiology_get_taxon, check locality IDs with the collection_no array on paleobiology_search_collections, or widen these filters.`;
}

/** Render an occurrence's age, echoing interval(s) and Ma. */
function fmtAge(o: OccurrenceRow): string {
  const interval = oneLine(
    o.late_interval ? `${o.early_interval} – ${o.late_interval}` : (o.early_interval ?? ''),
  );
  const ma = o.max_ma != null && o.min_ma != null ? `${o.max_ma}–${o.min_ma} Ma` : 'age unknown';
  return interval ? `${interval} (${ma})` : ma;
}

/** Render a modern coordinate pair, preserving unknowns. */
function fmtCoords(lng: number | undefined, lat: number | undefined): string {
  return lng != null && lat != null ? `${lat}, ${lng}` : 'unknown';
}

/** Render paleo-coordinates with the model name, preserving unknowns. */
function fmtPaleo(o: OccurrenceRow): string {
  let coordinates = 'unknown (no reconstruction)';
  if (o.paleolat != null && o.paleolng != null) coordinates = `${o.paleolat}, ${o.paleolng}`;
  else if (o.paleolat != null) coordinates = `latitude ${o.paleolat} (longitude unknown)`;
  else if (o.paleolng != null) coordinates = `longitude ${o.paleolng} (latitude unknown)`;
  return `${coordinates}${o.paleomodel ? ` [${oneLine(o.paleomodel)}]` : ''}`;
}
