/**
 * @fileoverview paleobiology_get_diversity — diversity / origination / extinction through time.
 * Bins a clade's diversity over an interval by period, epoch, or age and returns
 * the full bin set inline (a diversity curve tops out at the geologic-interval
 * count, ≤ ~100). No canvas spill.
 * @module mcp-server/tools/definitions/get-diversity.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '@/mcp-server/tools/blank-as-unset.js';
import { CountryFilterSchema } from '@/mcp-server/tools/country-filter.js';
import {
  FormationFilterSchema,
  IntervalFilterSchema,
  occurrenceSelection,
  selectionModifiers,
  selectionNotice,
} from '@/mcp-server/tools/occurrence-selection.js';
import { oneLine } from '@/mcp-server/tools/one-line.js';
import { ENVIRONMENTS } from '@/mcp-server/tools/paging.js';
import {
  emitNotice,
  ignoredFilterNotice,
  intervalPrecedenceNotice,
  joinNotices,
} from '@/mcp-server/tools/pbdb-notices.js';
import { getIntervalIndex } from '@/services/intervals/interval-index.js';
import { DiversitySummarySchema } from '@/services/pbdb/diversity-summary.js';
import { getPbdbService } from '@/services/pbdb/pbdb-service.js';
import type { DiversityFilter } from '@/services/pbdb/types.js';
import { PBDB_ATTRIBUTION } from '@/services/pbdb/types.js';

const COUNTS = ['genera', 'species', 'families'] as const;
const RESOLUTIONS = ['period', 'epoch', 'age'] as const;

const BinSchema = z
  .object({
    interval: z.string().describe('Geologic interval (bin) name, e.g. "Cretaceous".'),
    max_ma: z.number().describe('Older boundary of the bin in millions of years ago.'),
    min_ma: z.number().describe('Younger boundary of the bin in millions of years ago.'),
    sampled_in_bin: z.number().describe('Taxa with at least one occurrence inside this bin.'),
    implied: z
      .number()
      .describe(
        'PBDB’s experimental count of additional distinct taxa inferred from imprecisely identified occurrences in this bin.',
      ),
    originations: z
      .number()
      .describe(
        'First appearances within the selected occurrence set, including bin-only singletons; selection boundaries can truncate ranges.',
      ),
    extinctions: z
      .number()
      .describe(
        'Last appearances within the selected occurrence set, including bin-only singletons; these are not established biological extinctions.',
      ),
    range_through: z
      .number()
      .describe(
        'Taxa whose range crosses both boundaries of this bin (present before and after). Defaults to zero when PBDB omits X_bt.',
      ),
    n_occurrences: z.number().describe('Total fossil occurrences counted in this bin.'),
    singletons: z.number().optional().describe('Taxa found only in this bin (X_FL).'),
    first_through: z
      .number()
      .optional()
      .describe('Taxa first appearing in this bin and crossing its younger boundary (X_Ft).'),
    bottom_last: z
      .number()
      .optional()
      .describe('Taxa crossing the older boundary and last appearing in this bin (X_bL).'),
  })
  .describe(
    'One diversity bin (a single geologic interval) with turnover counts. Origination and extinction totals treat missing components as zero.',
  );

export const getDiversityTool = tool('paleobiology_get_diversity', {
  title: 'paleobiology-mcp-server: diversity through time',
  description:
    'Compute a diversity / origination / extinction curve for a clade across geologic time, binned by period, epoch, or age — answers "plot dinosaur genus diversity across the Mesozoic." Pass a clade-inclusive base_name (or base_id, the same clade by resolved taxon id — exactly one of the two) and bound the span by a named interval (e.g. "Mesozoic") or a max_ma/min_ma range; choose what to count (genera, species, or families) and the bin resolution. All bins return inline with turnover totals and available Foote counts (singletons, first_through, bottom_last and range_through). Counts reflect SAMPLED diversity, biased by collection effort and rock availability, not true past diversity.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    base_name: blankAsUnset(z.string().optional()).describe(
      'Clade-inclusive taxon to count, e.g. "Dinosauria" or "Ammonoidea" — this taxon and all descendants. PBDB can combine homonyms. Qualify the name (e.g. "Plantae:Ficus") or use base_id for one clade. Supply this or base_id (exactly one is required, never both).',
    ),
    base_id: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        'Clade-inclusive taxon to count, by PBDB taxon id — use accepted_no from paleobiology_get_taxon or an occurrence row for an accepted-clade search. Supply this or base_name (exactly one is required, never both).',
      ),
    count: blankAsUnset(z.enum(COUNTS).default('genera')).describe(
      'What to count per bin: "genera" (default), "species", or "families".',
    ),
    resolution: blankAsUnset(z.enum(RESOLUTIONS).default('period')).describe(
      'Bin resolution: "period" (default, coarse), "epoch", or "age" (finest). PBDB omits partial bins. Choose a resolution that fits inside the requested span.',
    ),
    ...selectionModifiers,
    timerule: selectionModifiers.timerule.describe(
      'How PBDB selects occurrences and assigns bins: "major" (default) requires more than half the occurrence age range, "contain" requires full containment, and "overlap" includes any overlap and can count one occurrence in multiple bins.',
    ),
    recent: z
      .boolean()
      .default(false)
      .describe(
        'When true, extend taxa PBDB knows are extant to the present instead of ending their ranges at the latest selected fossil. Default false preserves fossil-only counts; selection-boundary effects still apply.',
      ),
    country: blankAsUnset(CountryFilterSchema.optional()).describe(
      'PBDB country or continent codes, e.g. "US", "NOA,^US", or "!EUR,^IS".',
    ),
    state: blankAsUnset(z.string().optional()).describe(
      'Recorded state or province name, e.g. "Texas". Pair with country to distinguish repeated names.',
    ),
    county: blankAsUnset(z.string().optional()).describe(
      'Recorded county name, e.g. "Brewster". Pair with state and country to distinguish repeated names.',
    ),
    formation: FormationFilterSchema,
    lithology: blankAsUnset(z.string().optional()).describe(
      'Recorded source rock type or lithology, e.g. "mudstone". PBDB accepts comma lists, a leading ! to exclude the list, or ^ to subtract subsequent values (e.g. "carbonate,^bafflestone").',
    ),
    environment: blankAsUnset(z.enum(ENVIRONMENTS).optional()).describe(
      'Depositional environment: marine, terrestrial, or freshwater (lacustrine + fluvial).',
    ),
    lngmin: z
      .number()
      .min(-180)
      .max(180)
      .optional()
      .describe(
        'Western longitude edge in degrees; requires lngmax. A pair may cross the antimeridian.',
      ),
    lngmax: z
      .number()
      .min(-180)
      .max(180)
      .optional()
      .describe('Eastern longitude edge in degrees; requires lngmin.'),
    latmin: z
      .number()
      .min(-90)
      .max(90)
      .optional()
      .describe('Southern latitude edge in degrees; valid alone as a half-plane.'),
    latmax: z
      .number()
      .min(-90)
      .max(90)
      .optional()
      .describe(
        'Northern latitude edge in degrees; valid alone as a half-plane. PBDB normalizes inverted latitude bounds.',
      ),
    interval: IntervalFilterSchema,
    max_ma: z
      .number()
      .nonnegative()
      .optional()
      .describe(
        'Older bound of the span in millions of years ago. Ignored when interval is supplied. When paired with min_ma it must be strictly greater — max_ma is the deeper-time end of the span.',
      ),
    min_ma: z
      .number()
      .nonnegative()
      .optional()
      .describe(
        'Younger bound of the span in millions of years ago. Ignored when interval is supplied. When paired with max_ma it must be strictly smaller — min_ma is the nearer-to-present end of the span.',
      ),
  }),
  output: z.object({
    bins: z
      .array(BinSchema)
      .describe(
        'Per-interval diversity bins over the span, ordered oldest-first (oldest geologic interval, highest max_ma, first).',
      ),
    summary: DiversitySummarySchema.optional(),
  }),
  enrichment: {
    totalCount: z.number().describe('Number of geologic-interval bins returned.'),
    notice: z
      .string()
      .optional()
      .describe(
        'Effective time rule, sampled-turnover interpretation, extant-range policy, selection-boundary guidance, empty-result selectors and ignored-filter warnings.',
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
      reason: 'incomplete_bbox',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'Exactly one of lngmin and lngmax was supplied.',
      recovery:
        'Supply both lngmin and lngmax, or drop the longitude edge. A lone latmin or latmax is valid.',
    },
    {
      reason: 'missing_filter',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'Neither base_name nor base_id was supplied — a diversity curve needs a clade to count.',
      recovery:
        'Provide a clade-inclusive base_name (e.g. "Dinosauria"), or a base_id resolved with paleobiology_get_taxon, then retry.',
    },
    {
      reason: 'conflicting_taxon_filter',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'Both base_name and base_id were supplied — PBDB accepts only one clade selector.',
      recovery:
        'Send base_id alone when the taxon id is already resolved, or base_name alone when working from a name — drop the other and retry.',
    },
    {
      reason: 'inverted_ma_range',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'min_ma was greater than or equal to max_ma — the span is inverted or empty.',
      recovery:
        'Ages count backwards from the present: set max_ma to the older bound and min_ma to the younger one, so min_ma is strictly less than max_ma (e.g. max_ma 252, min_ma 66).',
    },
    {
      reason: 'pbdb_invalid_parameter',
      code: JsonRpcErrorCode.InvalidParams,
      thrownBy: 'service',
      when: 'PBDB refused a filter value it could not use, such as an unknown interval name — the message quotes its reason.',
      recovery:
        'Correct the value PBDB named in the message — confirm an interval name with paleobiology_list_intervals or a taxon name with paleobiology_get_taxon — or replace that filter with another one (a max_ma/min_ma range for an interval, base_id for a taxon), then retry.',
    },
  ],

  async handler(input, ctx) {
    if ((input.lngmin == null) !== (input.lngmax == null)) {
      throw ctx.fail('incomplete_bbox', 'A longitude box needs both lngmin and lngmax.', {
        ...ctx.recoveryFor('incomplete_bbox'),
      });
    }
    if (input.base_name == null && input.base_id == null) {
      throw ctx.fail(
        'missing_filter',
        'paleobiology_get_diversity needs a clade to count — supply base_name or base_id.',
      );
    }
    if (input.base_name != null && input.base_id != null) {
      throw ctx.fail(
        'conflicting_taxon_filter',
        `Got base_name "${input.base_name}" and base_id ${input.base_id} — PBDB accepts only one clade selector.`,
        { ...ctx.recoveryFor('conflicting_taxon_filter') },
      );
    }
    if (input.max_ma != null && input.min_ma != null && input.min_ma >= input.max_ma) {
      throw ctx.fail(
        'inverted_ma_range',
        `min_ma (${input.min_ma}) must be strictly less than max_ma (${input.max_ma}).`,
        { ...ctx.recoveryFor('inverted_ma_range') },
      );
    }

    const filter: DiversityFilter = {
      ...occurrenceSelection(input),
      count: input.count,
      resolution: input.resolution,
    };
    if (input.recent) filter.recent = true;

    const { bins, summary, warnings } = await getPbdbService().getDiversity(filter, ctx);
    // PBDB returns bins newest-first; present them oldest-first (highest max_ma
    // first) so the curve reads as a timeline and matches the output schema.
    bins.sort((a, b) => b.max_ma - a.max_ma);
    ctx.enrich({ attribution: PBDB_ATTRIBUTION });
    ctx.enrich.total(bins.length);
    ctx.log.info('Diversity curve', {
      base_name: input.base_name,
      base_id: input.base_id,
      bins: bins.length,
      warnings: warnings?.length ?? 0,
    });

    // An unresolvable base_name and a clade with no data in the span both return
    // zero bins; only PBDB's warning tells them apart.
    const clade = input.base_name ?? `taxon_no ${input.base_id}`;
    const precedence = intervalPrecedenceNotice(input);
    const selectors = Object.entries(input)
      .filter(
        ([key, value]) =>
          key !== 'base_name' &&
          key !== 'base_id' &&
          !(precedence && (key === 'max_ma' || key === 'min_ma')) &&
          value !== undefined,
      )
      .map(([key, value]) => `${key}=${value}`)
      .join(', ');
    const oldest = bins[0];
    const youngest = bins.at(-1);
    const edges =
      oldest && youngest
        ? `The oldest returned bin (${oldest.interval}) originations and youngest returned bin (${youngest.interval}) extinctions may be affected by selection boundaries.`
        : 'Selection boundaries can truncate ranges.';
    emitNotice(
      ctx,
      ignoredFilterNotice(warnings),
      precedence,
      selectionNotice(filter, 'diversity', bins.length),
      partialBinNotice(filter, bins.length === 0),
      `Originations and extinctions are first/last appearances within the selected occurrence set, not established biological events. ${edges} recent=${input.recent}: ${input.recent ? 'known extant taxa range through to the present; other boundary effects remain' : 'ranges end at the latest selected fossil, including known extant taxa'}.`,
      bins.length === 0
        ? `No diversity bins for "${clade}" over the requested span. Verify the taxon with paleobiology_get_taxon and confirm the interval/Ma range overlaps its fossil range. Applied selectors: ${selectors}.`
        : 'Implied counts are experimental estimates from imprecisely identified occurrences. Range-through counts taxa whose range crosses both boundaries of a bin.',
    );
    return summary === undefined ? { bins } : { bins, summary };
  },

  format: (result) => {
    const coverage = result.summary
      ? Object.entries(result.summary).map(([key, value]) => `- **${key}:** ${value}`)
      : [];
    if (result.bins.length === 0) {
      return [
        {
          type: 'text',
          text: ['No diversity bins matched the clade and span.', ...coverage].join('\n'),
        },
      ];
    }
    const header =
      '| interval | age (Ma) | sampled | implied | originations | extinctions | range-through | occurrences | singletons | first_through | bottom_last |';
    const sep = '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
    const rows = result.bins.map(
      (b) =>
        `| ${oneLine(b.interval)} | ${b.max_ma}–${b.min_ma} | ${b.sampled_in_bin} | ${b.implied} | ${b.originations} | ${b.extinctions} | ${b.range_through} | ${b.n_occurrences} | ${b.singletons ?? 'unknown'} | ${b.first_through ?? 'unknown'} | ${b.bottom_last ?? 'unknown'} |`,
    );
    return [
      {
        type: 'text',
        text: [
          `**${result.bins.length} diversity bin(s)** (sampled diversity)`,
          '',
          header,
          sep,
          ...rows,
          ...(coverage.length > 0 ? ['', '**PBDB occurrence coverage**', ...coverage] : []),
        ].join('\n'),
      },
    ];
  },
});

/** Widen only the cut edges. Keep the original outer bounds when replacing a named span. */
function partialBinNotice(filter: DiversityFilter, empty: boolean): string | undefined {
  const window = getIntervalIndex().diversityCuts(filter);
  if (!window) return undefined;
  const names = window.cuts.map((iv) => `${iv.name} (${iv.max_ma}–${iv.min_ma} Ma)`).join(' and ');
  const bounds: string[] = [];
  if (window.maxMa !== undefined) bounds.push(`max_ma=${window.maxMa}`);
  if (window.minMa !== undefined) bounds.push(`min_ma=${window.minMa}`);
  return joinNotices(
    `PBDB omits partial bins. On the bundled scale this window cuts ${names}. To include the full span, ${filter.interval ? 'replace interval with' : 'use'} ${bounds.join(' and ')}.`,
    empty && window.finer
      ? `To keep the original span, try resolution: "${window.finer}".`
      : undefined,
    'Partial bins can contribute to imprecise_time alongside other time exclusions.',
  );
}
