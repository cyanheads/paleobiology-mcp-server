/**
 * @fileoverview Domain and raw-upstream types for the Paleobiology Database (PBDB).
 *
 * Two layers:
 *  - `Pbdb*Record` — the raw shapes PBDB emits with `vocab=pbdb` (readable field
 *    names). Every geology/paleo/age-detail field is optional: PBDB sparsely
 *    populates paleo-coords, `late_interval`, `formation`, `lithology`, etc.
 *  - The normalized domain types (`Occurrence`, `Taxon`, …) the service returns
 *    and the tools surface. Absence is preserved as "unknown" — never defaulted
 *    to 0/empty-string.
 *
 * PBDB returns all numbers as JSON strings under some blocks (e.g. `lng`, `lat`,
 * `n_occs`) and as real numbers under others (e.g. `max_ma`, `paleolng`). The
 * normalizer coerces uniformly; raw types use `number | string` where observed.
 * @module services/pbdb/types
 */

import type { DiversitySummary } from './diversity-summary.js';

/** Leave five seconds for response shaping and transport inside a 60 s client budget. */
export const PBDB_DEADLINE_MS = 55_000;

/** PBDB taxonomic rank. Widened with `string` — PBDB ranks vary (e.g. "unranked clade"). */
export type TaxonRank =
  | 'subspecies'
  | 'species'
  | 'subgenus'
  | 'genus'
  | 'tribe'
  | 'subfamily'
  | 'family'
  | 'superfamily'
  | 'order'
  | 'class'
  | 'phylum'
  | 'kingdom'
  | 'unranked clade'
  | (string & {});

/** The coarse depositional-environment filter the agent picks. */
export type EnvironmentFilter = 'marine' | 'terrestrial' | 'freshwater';

/** The geologic-interval resolution for a diversity curve. */
export type DiversityResolution = 'period' | 'epoch' | 'age';

/** Taxa to count in a diversity curve. */
export type DiversityCount = 'genera' | 'species' | 'families';

/** PBDB temporal selection and diversity binning rules exposed to callers. */
export const TIME_RULES = ['contain', 'major', 'overlap'] as const;

/** PBDB occurrence preservation classes, combinable in a single request. */
export const PRESERVATION_TYPES = ['regular', 'form', 'ichno'] as const;

/** PBDB filters on the modifiers attached to a recorded identification. */
export const ID_QUALITIES = ['certain', 'genus_certain', 'uncertain', 'new'] as const;

/** Geologic-interval level in PBDB's international time scale. */
export type IntervalLevel = 'eon' | 'era' | 'period' | 'epoch' | 'age';

/**
 * The rank of any interval, bundled or upstream. The bundled PBDB scale uses only
 * the five {@link IntervalLevel} values; PBDB's other 64 time scales add `subage`,
 * `subepoch`, `zone`, `subzone`, `chron`, `subchron`, and `bin`, so an interval
 * resolved upstream widens to `string` — same treatment as {@link TaxonRank}.
 */
export type IntervalRank = IntervalLevel | (string & {});

// ─────────────────────────────────────────────────────────────────────────────
// Raw upstream records (vocab=pbdb)
// ─────────────────────────────────────────────────────────────────────────────

/** Raw `/occs/list` + `/occs/single` record in PBDB vocabulary. */
export interface PbdbOccurrenceRecord {
  abund_unit?: string;
  abund_value?: string | number;
  accepted_name?: string;
  accepted_no?: string;
  accepted_rank?: string;
  cc?: string;
  class?: string;
  collection_no?: string;
  county?: string;
  difference?: string;
  early_interval?: string;
  environment?: string;
  family?: string;
  formation?: string;
  genus?: string;
  geological_group?: string;
  geoplate?: string;
  identified_name?: string;
  identified_rank?: string;
  lat?: number | string;
  late_interval?: string;
  lithology1?: string;
  lithology2?: string;
  lng?: number | string;
  max_ma?: number;
  member?: string;
  min_ma?: number;
  occurrence_no: string;
  order?: string;
  paleolat?: number | string;
  paleolng?: number | string;
  paleomodel?: string;
  phylum?: string;
  reference_no?: string;
  reid_no?: string;
  state?: string;
  time_bins?: string;
}

/** Details of the matched name, independent of its accepted identity. */
interface TaxonDetails {
  authority?: string;
  common_name?: string;
  ecology?: Array<{ trait: string; value: string; inherited_from?: string }>;
  type_collection_no?: number;
}

/** A compact taxon record translated to readable keys at the PBDB boundary. */
export interface PbdbTaxonRecord extends TaxonDetails {
  accepted_name?: string;
  accepted_no?: string;
  accepted_rank?: string;
  class?: string;
  difference?: string; // taxonomic status, e.g. "nomen dubium" or "subjective synonym of"
  early_interval?: string;
  family?: string;
  firstapp_max_ma?: number;
  firstapp_min_ma?: number;
  genus?: string;
  is_extant?: string; // "extant" | "extinct"
  lastapp_max_ma?: number;
  lastapp_min_ma?: number;
  late_interval?: string;
  n_occs?: number | string;
  order?: string;
  orig_no?: string;
  parent_name?: string;
  parent_no?: string;
  phylum?: string;
  reference_no?: string;
  taxon_name?: string;
  taxon_no: string;
  taxon_rank?: string;
}

/** Raw `/occs/diversity` bin (vocab=pbdb). */
export interface PbdbDiversityRecord {
  implied_in_bin?: number;
  interval_name?: string;
  interval_no?: string;
  max_ma?: number;
  min_ma?: number;
  n_occs?: number;
  sampled_in_bin?: number;
  X_bL?: number; // last occ in bin, crosses BOTTOM boundary
  X_bt?: number; // crosses both boundaries (range-through)
  X_FL?: number; // found ONLY in bin (singleton — origination AND extinction)
  X_Ft?: number; // first occ in bin, crosses TOP boundary
}

/** Raw `/colls/list` record (vocab=pbdb, show=loc,strat,lith,env,time,paleoloc). */
export interface PbdbCollectionRecord {
  cc?: string;
  collection_aka?: string;
  collection_name?: string;
  collection_no: string;
  county?: string;
  early_interval?: string;
  environment?: string;
  formation?: string;
  geological_group?: string;
  lat?: number | string;
  late_interval?: string;
  lithdescript?: string;
  lithology1?: string;
  lithology2?: string;
  lng?: number | string;
  max_ma?: number;
  member?: string;
  min_ma?: number;
  n_occs?: number | string;
  paleolat?: number | string;
  paleolng?: number | string;
  paleomodel?: string;
  reference_no?: string;
  state?: string;
}

/**
 * Raw `/intervals/list` record (vocab=pbdb).
 *
 * `b_age` is the older (bottom) boundary, `t_age` the younger (top) one — the
 * inverse naming of the domain `max_ma`/`min_ma`. `parent_no` and `color` are
 * populated on the international scale and largely absent on the regional and
 * sub-stage ones; the endpoint has no `abbrev` at all.
 */
export interface PbdbIntervalRecord {
  b_age?: number;
  color?: string;
  interval_name?: string;
  interval_no: string;
  parent_no?: string;
  reference_no?: string;
  scale_no?: string;
  t_age?: number;
  type?: string;
}

/** Raw `/timescales/list` record (vocab=pbdb) — the scale_no → scale_name directory. */
export interface PbdbTimescaleRecord {
  scale_name?: string;
  scale_no: string;
}

/**
 * The non-record metadata a PBDB envelope carries.
 *
 * `warnings` is PBDB's channel for "I ignored something you sent" — an
 * unrecognized `lithology` value is dropped from the query and the FULL
 * unfiltered set comes back with HTTP 200, so a discarded warning reads as a
 * genuine match. An unmatched taxon name warns too, which is what separates
 * "your name was a typo" from "valid query, nothing overlapped".
 */
export interface PbdbResponseMeta {
  warnings?: string[];
}

/** List searches request the exact match count, independent of the page limit and offset. */
export interface PbdbSearchMeta extends PbdbResponseMeta {
  recordsFound: number;
}

/** A parsed PBDB envelope — the records plus the envelope metadata alongside them. */
export interface PbdbResponse<T, Meta extends PbdbResponseMeta = PbdbResponseMeta> {
  meta: Meta;
  records: T[];
  summary?: unknown;
}

// ─────────────────────────────────────────────────────────────────────────────
// Normalized domain types (surfaced to the agent)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A fossil occurrence — one identified specimen-set at one collection.
 *
 * Declared as a `type` (not `interface`) so it satisfies the canvas `Row`
 * constraint (`Record<string, unknown>`) when spilled — interfaces don't get an
 * implicit index signature, type aliases of optional members do.
 */
export type Occurrence = {
  occurrence_no: number;
  collection_no?: number;
  abund_value?: string;
  abund_unit?: string;
  identified_name?: string;
  identified_rank?: TaxonRank;
  reid_no?: number;
  name_status?: string;
  time_bins?: string;
  lithology?: string;
  secondary_lithology?: string;
  environment?: string;
  accepted_name?: string;
  accepted_rank?: TaxonRank;
  accepted_no?: number;
  early_interval?: string;
  late_interval?: string;
  max_ma?: number;
  min_ma?: number;
  lng?: number;
  lat?: number;
  paleolng?: number;
  paleolat?: number;
  paleomodel?: string;
  geoplate?: string;
  formation?: string;
  geological_group?: string;
  member?: string;
  cc?: string;
  state?: string;
  county?: string;
  classification?: TaxonClassification;
  reference_no?: number;
};

/** Higher classification block. */
export type TaxonClassification = {
  phylum?: string;
  class?: string;
  order?: string;
  family?: string;
  genus?: string;
};

/** A first- or last-appearance window (FAD/LAD). */
export interface AppearanceWindow {
  interval?: string;
  max_ma?: number;
  min_ma?: number;
}

/** A taxon record + its fossil temporal range. */
export interface Taxon extends TaxonDetails {
  accepted_name?: string;
  accepted_no?: number;
  accepted_rank?: TaxonRank;
  /** One page of immediate children — set only when a children lookup was requested. */
  children?: TaxonStub[];
  /** Offset the children page started at. Set alongside `children`. */
  children_offset?: number;
  /** True when immediate children remain past this page. Set alongside `children`. */
  children_truncated?: boolean;
  classification: TaxonClassification;
  extant?: boolean;
  /** A literal-name check was attempted but could not establish all alternatives. */
  homonymCheckIncomplete?: true;
  homonyms?: TaxonHomonym[];
  name?: string;
  occurrence_count?: number;
  parent_name?: string;
  parent_no?: number;
  range: {
    first_appearance: AppearanceWindow;
    last_appearance: AppearanceWindow;
  };
  rank?: TaxonRank;
  reference_no?: number;
  status?: string;
  taxon_no: number;
}

/** A distinct matched name, before any redirection to an accepted taxon. */
export interface TaxonHomonym {
  class?: string;
  name: string;
  occurrence_count?: number;
  phylum?: string;
  rank: TaxonRank;
  taxon_no: number;
}

/** A compact child-taxon stub. */
export interface TaxonStub {
  accepted_name?: string;
  accepted_no?: number;
  accepted_rank?: TaxonRank;
  name?: string;
  occurrence_count?: number;
  rank?: TaxonRank;
  status?: string;
  synonym_of?: string;
  taxon_no: number;
}

/**
 * One diversity bin (one geologic interval). PBDB labels every bin with its
 * interval name and Ma boundaries — `interval`/`max_ma`/`min_ma` are always
 * present (the normalizer rejects any bin that omits them), so they're required.
 */
export interface DiversityBin {
  bottom_last?: number; // X_bL
  extinctions: number; // X_bL + X_FL — taxa whose last occurrence is in this bin
  first_through?: number; // X_Ft
  implied: number;
  interval: string;
  max_ma: number;
  min_ma: number;
  n_occurrences: number;
  originations: number; // X_Ft + X_FL — taxa whose first occurrence is in this bin
  range_through: number; // X_bt — taxa crossing both boundaries
  sampled_in_bin: number;
  singletons?: number; // X_FL
}

/**
 * One geologic time interval — from the bundled PBDB snapshot, or resolved
 * upstream when the snapshot has no interval by that name.
 */
export interface Interval {
  abbrev?: string;
  color?: string;
  interval_no: number;
  level: IntervalRank;
  max_ma: number;
  min_ma: number;
  name: string;
  parent_no?: number;
  /**
   * The PBDB time scale this interval belongs to (e.g. "Mesozoic Subages").
   * Set only on an upstream-resolved interval — every bundled interval is on the
   * PBDB international scale, which `snapshot_version` names.
   */
  scale?: string;
}

/** A fossil collection (locality). */
export interface Collection {
  cc?: string;
  collection_aka?: string;
  collection_name?: string;
  collection_no: number;
  county?: string;
  early_interval?: string;
  environment?: string;
  formation?: string;
  geological_group?: string;
  lat?: number;
  late_interval?: string;
  lithology?: string;
  lithology_description?: string;
  lng?: number;
  max_ma?: number;
  member?: string;
  min_ma?: number;
  n_occs?: number;
  paleolat?: number;
  paleolng?: number;
  paleomodel?: string;
  reference_no?: number;
  secondary_lithology?: string;
  state?: string;
}

/** Selection applied upstream before paging localities or occurrences, or computing diversity. */
export interface OccurrenceSelection {
  /** Clade-inclusive taxon id — PBDB `base_id=txn:<n>`. Mutually exclusive with `baseName`. */
  baseId?: number;
  baseName?: string;
  collectionName?: string;
  country?: string;
  county?: string;
  environment?: EnvironmentFilter;
  formation?: string;
  idQuality?: (typeof ID_QUALITIES)[number];
  interval?: string;
  /** Substitutions to disclose on both a successful selection and a rejected query. */
  intervalAliasNotice?: string;
  latmax?: number;
  latmin?: number;
  lithology?: string;
  lngmax?: number;
  lngmin?: number;
  maxMa?: number;
  minMa?: number;
  preservation?: readonly (typeof PRESERVATION_TYPES)[number][];
  state?: string;
  timerule?: (typeof TIME_RULES)[number];
}

/** Filter args for an occurrence search. */
export interface OccurrenceFilter extends OccurrenceSelection {
  /** Restrict to occurrences from a single collection (locality) — PBDB `coll_id`. */
  collectionNo?: number;
  identification?: 'latest' | 'original';
  limit: number;
  /** Matches recorded names syntactically, including PBDB comma lists and wildcards. */
  matchName?: string;
  /** Rows to skip before this page — PBDB `offset`, paired with `limit`. */
  offset: number;
  referenceNo?: number;
  taxonName?: string;
}

/**
 * Lookup args for a taxon resolution — by name or by id, optionally pulling one
 * page of immediate children starting at `childrenOffset`.
 */
export interface TaxonLookup {
  childrenOffset?: number;
  name?: string;
  showChildren: boolean;
  taxonNo?: number;
}

/** Filter args for a collection search. */
export interface CollectionFilter extends OccurrenceSelection {
  /** Restrict to known locality IDs — comma-separated PBDB `coll_id`. */
  collectionNos?: number[];
  limit: number;
  offset: number;
  referenceNo?: number;
}

/**
 * Filter args for a diversity curve. Exactly one clade selector is required —
 * `baseName` or `baseId`; the tool boundary rejects neither and both.
 */
export interface DiversityFilter extends OccurrenceSelection {
  count: DiversityCount;
  /** Extend known extant taxa to the present; false omits PBDB's presence parameter. */
  recent?: boolean;
  resolution: DiversityResolution;
}

/** A paged collection result with truncation disclosure. */
export interface CollectionResult {
  /** The limit that was applied. */
  cap: number;
  collections: Collection[];
  /** Offset this page started at. */
  offset: number;
  /** Number of rows returned in this page. */
  shown: number;
  /** True upstream match count (PBDB `records_found`), independent of limit/offset. */
  total: number;
  /** True when records remain past this page — `offset + shown < total`. */
  truncated: boolean;
  /** Non-fatal upstream warnings — a filter value PBDB did not recognize and ignored. */
  warnings?: string[];
}

/** A diversity curve with optional upstream coverage and warnings. */
export interface DiversityResult {
  bins: DiversityBin[];
  summary?: DiversitySummary;
  warnings?: string[];
}

/** One page of an occurrence search plus the upstream metadata (true match count, warnings). */
export interface OccurrenceSearch {
  meta: PbdbSearchMeta;
  rows: Occurrence[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Bibliographic references (`refs/list`)
// ─────────────────────────────────────────────────────────────────────────────

/** One name in PBDB's `show=authorlist` split — either side may be missing, or both. */
export interface PbdbReferenceName {
  firstname?: string;
  lastname?: string;
}

/**
 * Raw `/refs/list` record (vocab=pbdb, show=both,authorlist). PBDB omits an
 * absent field rather than sending it empty; `formatted` is its HTML-formatted
 * citation. `author`/`editors` are PBDB's own split of the author fields — one
 * entry can be `{}` where the source data has an empty name.
 */
export interface PbdbReferenceRecord {
  author?: PbdbReferenceName[];
  doi?: string;
  editors?: PbdbReferenceName[];
  firstpage?: string;
  formatted?: string;
  language?: string;
  lastpage?: string;
  publication_type?: string;
  publisher?: string;
  pubno?: string;
  pubtitle?: string;
  pubvol?: string;
  pubyr?: string;
  reference_no?: string;
  reftitle?: string;
}

/** A person named on a reference; nameless upstream entries are dropped. */
export interface ReferenceName {
  first_name?: string;
  last_name?: string;
}

/**
 * A bibliographic reference. Citation, title and publication are HTML-decoded text;
 * years and pages stay strings (`"viii"`, `"e0207935:1"`). Absent fields stay absent.
 */
export interface Reference {
  authors?: ReferenceName[];
  citation: string;
  doi?: string;
  editors?: ReferenceName[];
  first_page?: string;
  issue?: string;
  language?: string;
  last_page?: string;
  publication?: string;
  publication_type?: string;
  publisher?: string;
  reference_no: number;
  title?: string;
  volume?: string;
  year?: string;
}

/** A batch reference lookup: the found references in request order, and the misses. */
export interface ReferenceLookup {
  not_found: number[];
  references: Reference[];
}

/** PBDB's datainfo metadata identifies public records as CC0 1.0. */
export const PBDB_ATTRIBUTION = 'Data from the Paleobiology Database (paleobiodb.org), CC0 1.0.';
