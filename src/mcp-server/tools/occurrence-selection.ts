/**
 * @fileoverview Occurrence selection shared by locality, occurrence and diversity queries.
 * @module mcp-server/tools/occurrence-selection
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { blankAsUnset } from '@/mcp-server/tools/blank-as-unset.js';
import { resolveCountry } from '@/mcp-server/tools/country-filter.js';
import { ENVIRONMENTS } from '@/mcp-server/tools/paging.js';
import { joinNotices } from '@/mcp-server/tools/pbdb-notices.js';
import { resolveIntervalSelection } from '@/services/intervals/interval-index.js';
import {
  ID_QUALITIES,
  type OccurrenceSelection,
  PRESERVATION_TYPES,
  TIME_RULES,
} from '@/services/pbdb/types.js';

/** PBDB applies the same named span to searches and diversity bins. */
export const IntervalFilterSchema = blankAsUnset(z.string().optional()).describe(
  'Named geologic interval, e.g. "Maastrichtian". Upper, Lower and Mid mean Late, Early and Middle. A comma list or hyphenated range spans the oldest through youngest named intervals. Unicode dashes work between bundled international names, e.g. "Givetian–Famennian". Takes precedence over max_ma and min_ma.',
);

/** All clade selectors share syntax but differ in exclusivity rules. */
export function baseNameSchema(rule: string) {
  return blankAsUnset(z.string().optional()).describe(
    `Include descendants. List clades with commas (Tyrannosauridae,Ceratopsidae) or exclude a subgroup under PBDB’s classification (Dinosauria^Aves). Abbreviations (T., Tyr., Canis l.) and wildcards (., %, _) act as patterns. PBDB can combine homonyms. Qualify the name (Plantae:Ficus) or use base_id for one clade. paleobiology_get_taxon resolves one name or ID. ${rule}`,
  );
}

/** A locality may still match through a second rock type. */
export const LithologyFilterSchema = blankAsUnset(z.string().optional()).describe(
  'Recorded rock name or type, e.g. "mudstone". Use a comma list, a leading ! to exclude the list, or ^ before each value to subtract, e.g. "siliciclastic,^sandstone,^mudstone". A locality can still match through another rock type.',
);

/** PBDB matches the entire pattern against both locality names. */
export const CollectionNameFilterSchema = blankAsUnset(z.string().optional()).describe(
  'One substring of a primary or alternate collection name, e.g. "East of Huxley". May match several sites. Commas are literal. Use % for any sequence and _ for one character.',
);

/** A stored name can include a stratigraphic suffix. */
export const FormationFilterSchema = blankAsUnset(z.string().optional()).describe(
  'Stored formation name, e.g. "Hell Creek". Trims surrounding whitespace and preserves comma lists, SQL wildcards and suffixes such as Formation, Group or Member. Include a suffix only when part of the stored name.',
);

/** PBDB's broad depositional categories overlap. */
export const EnvironmentFilterSchema = blankAsUnset(z.enum(ENVIRONMENTS).optional()).describe(
  'Broad depositional category: marine, terrestrial, or freshwater (lacustrine + fluvial). Omit for all. Terrestrial and freshwater overlap, so do not add their counts. Recorded environment labels can be more specific.',
);

/** None of these modifiers satisfies PBDB's minimum selector requirement. */
export const selectionModifiers = {
  timerule: blankAsUnset(z.enum(TIME_RULES).optional()).describe(
    'How much of the record’s age range must fall inside the interval or Ma window? "major" (default) requires more than half, "contain" requires the entire range, and "overlap" accepts any positive overlap. Without a window this has no effect on searches.',
  ),
  preservation: z
    .array(z.enum(PRESERVATION_TYPES).describe('PBDB preservation class.'))
    .min(1)
    .optional()
    .describe(
      'Include occurrences of regular taxa (regular), form taxa (form), or trace fossils (ichno). Specify one or more classes. Omit for all.',
    ),
  id_quality: blankAsUnset(z.enum(ID_QUALITIES).optional()).describe(
    'Filter by recorded identification modifiers. "certain" excludes uncertain identifications, "genus_certain" checks only genus and subgenus, "uncertain" selects uncertain identifications, and "new" selects identifications marked as new taxa. Omit for all.',
  ),
};

/** Parsed selection fields. Each tool validates its own required selectors and combinations. */
interface SelectionInput {
  base_id?: number | undefined;
  base_name?: string | undefined;
  collection_name?: string | undefined;
  country?: string | undefined;
  county?: string | undefined;
  environment?: OccurrenceSelection['environment'];
  formation?: string | undefined;
  id_quality?: OccurrenceSelection['idQuality'];
  interval?: string | undefined;
  latmax?: number | undefined;
  latmin?: number | undefined;
  lithology?: string | undefined;
  lngmax?: number | undefined;
  lngmin?: number | undefined;
  max_ma?: number | undefined;
  min_ma?: number | undefined;
  preservation?: OccurrenceSelection['preservation'];
  state?: string | undefined;
  timerule?: OccurrenceSelection['timerule'];
}

/** Extra selectors on list searches. Only occurrences accept taxon_name or match_name. */
export interface SearchInput extends SelectionInput {
  collection_no?: number | number[] | undefined;
  match_name?: string | undefined;
  reference_no?: number | undefined;
  taxon_name?: string | undefined;
}

/** PBDB rejects a list with only modifiers or pagination parameters. */
export function hasSearchFilter(input: SearchInput): boolean {
  return (
    input.base_name != null ||
    input.base_id != null ||
    input.taxon_name != null ||
    input.match_name != null ||
    input.lithology != null ||
    input.collection_no != null ||
    input.collection_name != null ||
    input.reference_no != null ||
    input.interval != null ||
    input.max_ma != null ||
    input.min_ma != null ||
    input.lngmin != null ||
    input.lngmax != null ||
    input.latmin != null ||
    input.latmax != null ||
    input.environment != null ||
    input.country != null ||
    input.state != null ||
    input.county != null ||
    input.formation != null
  );
}

/** Keep omitted fields absent, including the upstream default time rule. */
export function occurrenceSelection(input: SelectionInput, ctx: Context): OccurrenceSelection {
  const filter: OccurrenceSelection = {};
  if (input.base_name) filter.baseName = input.base_name;
  if (input.base_id != null) filter.baseId = input.base_id;
  if (input.interval) Object.assign(filter, resolveIntervalSelection(input.interval));
  if (input.max_ma != null) filter.maxMa = input.max_ma;
  if (input.min_ma != null) filter.minMa = input.min_ma;
  if (input.timerule) filter.timerule = input.timerule;
  if (input.preservation) filter.preservation = input.preservation;
  if (input.id_quality) filter.idQuality = input.id_quality;
  if (input.lngmin != null) filter.lngmin = input.lngmin;
  if (input.lngmax != null) filter.lngmax = input.lngmax;
  if (input.latmin != null) filter.latmin = input.latmin;
  if (input.latmax != null) filter.latmax = input.latmax;
  if (input.formation) filter.formation = input.formation;
  if (input.collection_name) filter.collectionName = input.collection_name;
  if (input.country) filter.country = resolveCountry(input.country, ctx);
  if (input.state) filter.state = input.state;
  if (input.county) filter.county = input.county;
  if (input.lithology) filter.lithology = input.lithology;
  if (input.environment) filter.environment = input.environment;
  return filter;
}

/** Occurrences and diversity both report assignments without a time window. */
export function selectionNotice(
  filter: OccurrenceSelection,
  target: 'search' | 'occurrences' | 'diversity',
  total: number,
): string {
  const timed =
    target !== 'search' || filter.interval || filter.maxMa != null || filter.minMa != null;
  return joinNotices(
    timed ? `PBDB time rule: timerule=${filter.timerule ?? 'major'}.` : undefined,
    // Empty-result guidance already lists the supplied modifiers with the other selectors.
    total && filter.preservation ? `preservation=${filter.preservation.join(',')}.` : undefined,
    total && filter.idQuality ? `id_quality=${filter.idQuality}.` : undefined,
  );
}
