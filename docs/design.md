# paleobiology-mcp-server — Design

The deep-time counterpart to `gbif-biodiversity-mcp-server`: fossil biodiversity over the
[Paleobiology Database](https://paleobiodb.org) (PBDB), a community-curated record of where
and when life existed across ~540 million years. Keyless, CC0 1.0.

> **Identity:** the display name is the hyphenated repo name `paleobiology-mcp-server` on
> every surface (`createApp()` `name`/`title`, manifest `display_name`, docs headers).
> Never a Title-Cased "Pretty Name". The tool prefix is `paleobiology_`.

---

## MCP Surface

### Tools

| Tool | Summary | readOnlyHint | openWorldHint | Key inputs | Output shape |
|---|---|---|---|---|---|
| `paleobiology_search_occurrences` | Fossil occurrences by taxon, time, geography, formation, and environment. First-page spill stages a bounded matching set. | `true` | `true` | `base_name` \| `base_id` \| `taxon_name` \| `match_name`, `collection_no` (one ID), `collection_name`, `reference_no`, `identification` (`latest` by default or `original`), `interval` \| (`max_ma`, `min_ma`), longitude/latitude bounds, `country`, `state`, `county`, `formation`, `lithology`, `environment`, `preservation`, `id_quality`, `timerule`, `limit` (default 25, capped inline), `offset`, `canvas_id`, `table_name` | `{ occurrences[], spilled, canvas_id?, table_name?, row_count }` + enrichment `totalCount`, `notice?` |
| `paleobiology_get_taxon` | Matched taxon record, accepted identity and status, classification, range, and optional children. | `true` | `true` | `name` \| `taxon_no`, `show_children` (default false), `children_offset` | `{ taxon_no, name, rank, authority?, common_name?, type_collection_no?, ecology?, reference_no?, accepted_no, accepted_name, accepted_rank, status?, classification, parent_no?, parent_name?, extant?, first_appearance, last_appearance, occurrence_count?, homonyms?, children?, children_offset?, children_truncated? }` |
| `paleobiology_get_diversity` | Selected-set diversity and first/last appearances, with edge-bin and extant-policy notices. | `true` | `true` | `base_name` \| `base_id`, `count` (genera/species/families), `resolution` (period/epoch/age), `interval` \| (`max_ma`, `min_ma`), `collection_name`, `country`, `state`, `county`, `formation`, `lithology`, `environment`, `preservation`, `id_quality`, longitude/latitude bounds, `recent` (default false), `timerule` (`major`, `contain`, `overlap`) | `{ bins[], summary? }` plus time-rule and selection notices |
| `paleobiology_list_intervals` | The geologic time scale: eons→ages with absolute-age boundaries (Ma) and nesting. Reference lookup that grounds every temporal filter; translates "Late Cretaceous" ↔ "100.5–66.0 Ma". Browsing and every international-scale name come from the bundled PBDB international snapshot with no upstream call; a name outside it (`Late Maastrichtian`, `Lancian`) uses PBDB’s other scales. | `true` | `true` | `name` (one name, substring match against the snapshot, exact match upstream), `min_ma` (≥0), `max_ma` (≥0), `level` (enum: `"eon"` \| `"era"` \| `"period"` \| `"epoch"` \| `"age"`) | `{ intervals[{ …, scale? }], source, snapshot_version }` |
| `paleobiology_search_collections` | Fossil localities with strata, lithology, environment, and occurrence count; paginated inline. | `true` | `true` | `collection_no` (up to 10,000 IDs, first 1,000 distinct attempted), `collection_name`, `reference_no`, `base_name` \| `base_id`, `interval` \| (`max_ma`, `min_ma`), longitude/latitude bounds, `country`, `state`, `county`, `formation`, `lithology`, `environment`, `preservation`, `id_quality`, `timerule`, `limit` (default 25, capped inline), `offset` | `{ collections[{ collection_no, collection_name?, collection_aka?, reference_no?, … }], remaining_collection_nos? }` + enrichment `totalCount`, `truncated?`, `shown?`, `cap?`, `notice?` |
| `paleobiology_get_references` | Resolve the first 500 distinct reference IDs in one request; unattempted IDs return separately from misses. | `true` | `true` | `reference_nos` (nonempty positive-integer list; repeats resolved once) | `{ references[{ reference_no, citation, title?, year?, authors?, editors?, publication?, volume?, issue?, first_page?, last_page?, publisher?, language?, doi?, publication_type? }], not_found[], remaining_reference_nos? }` |
| `paleobiology_dataframe_query` | Run read-only SQL over occurrence result sets staged on a DataCanvas by `paleobiology_search_occurrences` (count by interval, group by formation/country, roll up by family, map by region). | `true` | `false` | `canvas_id`, `sql` (SELECT, SHOW, DESCRIBE) | `{ rows[], row_count, truncated? }` |
| `paleobiology_dataframe_describe` | List the tables and columns staged on a canvas — discover names before writing SQL for `paleobiology_dataframe_query`. | `true` | `false` | `canvas_id` | `{ tables[{ name, kind, row_count, columns[] }] }` |
| `paleobiology_dataframe_drop` | Drop a staged table from a canvas to free memory before its TTL expires. Opt-in — listed only when DataCanvas is on and `PALEOBIOLOGY_DATAFRAME_DROP_ENABLED=true`. | `false` | `false` | `canvas_id`, `table_name` | `{ dropped, table_name }` |

Tool counts: **6, 8, or 9 listed tools** — 6 domain/workflow tools + the standardized
3-tool DataCanvas set, which is listed only when DataCanvas is on (`CANVAS_PROVIDER_TYPE=duckdb`):
query and describe with the canvas, drop also behind its own flag. Gated tools register
through `disabledTool()`, so they stay off `tools/list` but appear on the HTTP landing page
with the setting that enables them. Exactly **one** domain tool
spills to a canvas: `paleobiology_search_occurrences` (occurrence rows are tabular and
analytical — count by interval, group by formation/country over large broad-query
sets). `paleobiology_get_diversity` and `paleobiology_search_collections` were pruned from the
spill path by the earns-its-keep gate (see Design Decisions). The DataCanvas standard for any
server that still spills is three tools:
`paleobiology_dataframe_query` (mandatory — the framework's contract is hard: **any tool that
emits a `canvas_id` MUST ship a `dataframe_query` tool in the same server, or the `canvas_id`
is dead output the agent cannot reach**), `paleobiology_dataframe_describe` (lists staged
tables/columns so the agent can discover names before writing SQL), and
`paleobiology_dataframe_drop` (opt-in, listed only when DataCanvas is on and
`PALEOBIOLOGY_DATAFRAME_DROP_ENABLED=true`, default off — so the surface is 6 tools with the canvas off,
8 by default, 9 with drop enabled too). See `api-canvas`.

### Resources

| URI Template | Returns | Tool-coverage note |
|---|---|---|
| `paleobiology://occurrence/{occurrence_no}` | One occurrence with its latest identification, publication, stage assignments, coordinates, classification, strata, lithology, environment and abundance where recorded. | Use `paleobiology_search_occurrences` with `identification: "original"` for the initial identification. |
| `paleobiology://taxon/{taxon_no}` | One taxon record + fossil range + classification. | Mirror of `paleobiology_get_taxon` by `taxon_no`. |
| `paleobiology://reference/{reference_no}` | One bibliographic reference (formatted citation + structured fields). | Mirror of one `paleobiology_get_references` entry; a miss fails `reference_not_found`. |

Resources are supplementary (many clients are tool-only). All three are read-only, stable-URI,
useful-as-injectable-context lookups whose data is fully reachable through the tool surface.
`occurrence_no` and `taxon_no` are positive decimal integers up to `Number.MAX_SAFE_INTEGER`. Leading zeros are allowed. Take them from
`paleobiology_search_occurrences` / `paleobiology_get_taxon` output respectively;
`reference_no` comes from occurrence, collection, or matched taxon records. Its resource path accepts 1–15 decimal digits without leading zeros.

### Prompts

None in v1. The server is data/lookup-oriented; there is no recurring multi-step interaction
pattern that a prompt template improves over the tool descriptions. (A future
`fossil_vs_living` prompt that scaffolds the GBIF cross-domain comparison is a candidate —
deferred.)

---

## Overview

PBDB is a single keyless provider at `https://paleobiodb.org/data1.2/`. It answers the
deep-time questions the rest of the biodiversity fleet can't: where and *when* a clade lived,
when it first appeared, when it went extinct, and how its diversity rose and fell across
geologic time. `gbif-biodiversity-mcp-server` answers "where does this species live *now*";
this server answers "where and *when* did this lineage live, and when did it die out." The
pairing — modern + fossil occurrences of one lineage across the whole of time — is the
headline cross-domain story (see Workflow Analysis #4).

Queries combine three filter axes: **taxonomic** (a taxon name, or the resolved integer
`taxon_no`), **temporal** (a named interval like `Cretaceous`, or a `max_ma`/`min_ma` range
in millions of years), and **spatial** (a lat/lng bounding box). The native temporal axis is
geologic time, so every temporal answer echoes **both** the named interval and the absolute
Ma boundaries. `paleobiology_list_intervals` is the rosetta stone that lets an agent move
between the two.

The primary agent workflows: (1) find fossil occurrences of a taxon and map where/when it
lived; (2) get a taxon's fossil range (first/last appearance, extinction); (3) plot diversity
or extinction/origination through time for a clade; (4) translate named intervals ↔ Ma; (5)
find localities in a region and the strata + fauna they yield; (6) reconcile a fossil lineage
against its living relatives in GBIF.

PBDB returns compact field codes by default. Most requests use `vocab=pbdb` for readable
fields. Taxon single and child lookups use compact vocabulary because it preserves the
matched rank (`rnk`) independently of the accepted rank (`acr`); a shared adapter converts
those records to readable fields before normalization. Raw codes never reach the agent.

---

## Requirements

**Functional**

- Search fossil occurrences by any combination of taxon, geologic interval (named or Ma
  range), geographic bbox, and depositional environment.
- Resolve a taxon name → matched and accepted identities, full classification, parent +
  immediate children, occurrence count, and FAD/LAD fossil range.
- Compute diversity / origination / extinction through time for a clade, binned at a
  selectable resolution (period / epoch / age).
- Look up geologic intervals and their absolute-age (Ma) boundaries and nesting, both
  name→Ma and Ma→names.
- Find fossil collections (localities) by area + interval with their strata, lithology,
  environment, and the occurrence-record count for the locality or selected clade.
- Resolve the `reference_no` on occurrence, collection, and matched taxon records to bibliographic citations,
  many ids per call.
- Surface modern and paleo-coordinates where recorded, distinctly labeled.
- Echo named intervals and Ma boundaries where available.
- Stage large analytical occurrence result sets on a DataCanvas and expose read-only SQL over
  them. Diversity bins (bounded, ≤ ~100) and collection localities (a find-then-drill-in
  index) return inline — paginated/capped, not staged (see Design Decisions: earns-its-keep
  gate).

**Non-functional / constraints**

- **No auth, no API key.** PBDB is fully open. Server runs in `MCP_AUTH_MODE=none`; tools
  carry no auth scopes.
- **Source credit.** PBDB reports CC0 1.0 in its `datainfo` metadata and [User Guide §1.6.4](https://escholarship.org/content/qt9gg7n69f/qt9gg7n69f.pdf#page=6). Keep the database name on responses and resolve the underlying publications for scientific citations.
- **Rate limits.** PBDB publishes no hard rate limit. Avoid redundant requests and use bounded backoff. Each invocation allows 55 seconds for PBDB work, including body reads, retries, backoff and dependent requests. This leaves five seconds for response formatting and transport within a 60-second client budget. Caller cancellation propagates.
- **Data freshness:** occurrence/taxon/diversity/collection data is live (queried per call).
  The geologic time scale ships as a dated snapshot of PBDB’s international scale.
  A sub-stage or regional name outside the snapshot is resolved live and labeled with its source and scale.
- **Paging:** PBDB list endpoints accept `limit` + `offset`, and `rowcount` adds
  `records_found` (the true match count, independent of paging) to the envelope. The list
  searches send it, so truncation is a known fact rather than an inference and the disclosure
  (`truncated`, `shown`, `cap` via `ctx.enrich.truncated(...)`, plus `totalCount` via
  `ctx.enrich.total(...)`) states the real remainder. Cost: an upstream COUNT pass per call.
  PBDB's companion `records_returned` is not usable — it goes negative once `offset` runs past
  the end — so count the parsed rows instead.
- **Zod constraints:** IDs are positive integers; Ma values are nonnegative; `limit` accepts positive integers and defaults to 25; longitude spans −180…180 and latitude −90…90. Environment, count, resolution, and interval level use explicit enums. Country syntax is validated before upstream requests. Format constraints live in schemas, not only in descriptions.

**Out of scope (v1)**

- Writing to PBDB (it is read-only; PBDB edits happen through its own authenticated UI).
- Phylogenetic tree reconstruction / cladistics beyond PBDB's stored parent/child taxonomy.
- Paleo-map image rendering (we return paleo-coordinates as numbers; plotting is the client's
  job).
- The future `macrostrat` rock-column integration (separate server).

---

## Data Model

PBDB IDs are integers, often surfaced in a prefixed form (`occ:139292`, `txn:54833`,
`col:11917`, `int:111`). The service strips/adds the prefix as the endpoint requires
(`occs/single` takes `id=occ:NNN` or a bare integer; list filters take bare integers). Tools
surface **bare integers** to the agent and document which tool emits each.

> **How an agent obtains each ID:**
> - `occurrence_no` ← `paleobiology_search_occurrences` output rows.
> - `taxon_no` ← the matched record from `paleobiology_get_taxon`. Its `accepted_no`, also
>   available on occurrence rows, is the `base_id` for an accepted-clade search.
> - `collection_no` ← `paleobiology_search_occurrences` (each occurrence carries its
>   collection ref) or `paleobiology_search_collections` output.
> - `canvas_id` ← `paleobiology_search_occurrences` when a result spills (the only tool that
>   stages a canvas).
> - `reference_no` ← occurrence, collection, or matched taxon records; `paleobiology_get_references` and the
>   `paleobiology://reference/{reference_no}` resource resolve it to a citation.

```ts
/** A fossil occurrence — one identified specimen-set at one collection. */
interface Occurrence {
  occurrence_no: number;          // PBDB occurrence id (bare int)
  collection_no?: number;         // the locality this came from → search_collections
  abund_value?: string;           // numeric, ordinal or categorical
  abund_unit?: string;            // independent of the value
  identified_name?: string;       // selected identification, latest by default
  reid_no?: number;               // when the selected record is a reidentification
  name_status?: string;           // relationship to the accepted name
  time_bins?: string;             // comma-separated PBDB stage assignments
  identified_rank?: TaxonRank;
  accepted_name?: string;         // may differ from the selected identification
  accepted_rank?: TaxonRank;
  accepted_no?: number;           // taxon_no of the accepted name → get_taxon
  early_interval?: string;        // e.g. "Late Maastrichtian"
  late_interval?: string;         // present when the age spans two named intervals
  max_ma?: number;                // older bound (Ma)
  min_ma?: number;                // younger bound (Ma)
  // Two coordinate systems — label distinctly, never conflate:
  lng?: number; lat?: number;     // MODERN position (where the rock is today)
  paleolng?: number; paleolat?: number; // PALEO position (where it sat at deposition)
  paleomodel?: string;            // plate model used (e.g. "gplates")
  geoplate?: string;              // tectonic plate id
  // Geology / locality:
  formation?: string;
  geological_group?: string; member?: string;
  lithology?: string; secondary_lithology?: string; environment?: string;
  classification?: Taxon["classification"]; // accepted lineage
  cc?: string;                    // PBDB geographic code
  state?: string; county?: string;
  reference_no?: number;          // publication for the selected identification
}

/** A taxon record + its fossil temporal range. */
interface Taxon {
  taxon_no: number;               // matched taxon id (bare int)
  name?: string;                  // matched name
  authority?: string; common_name?: string;
  type_collection_no?: number;    // type locality → search_collections
  ecology?: { trait: string; value: string; inherited_from?: string }[];
  accepted_no?: number;           // accepted-clade search selector
  accepted_name?: string;
  accepted_rank?: TaxonRank;
  status?: string;                // PBDB taxonomic status, verbatim
  reference_no?: number;          // publication used to enter the matched name
  rank?: TaxonRank;
  parent_no?: number;             // immediate parent taxon
  parent_name?: string;
  classification: {               // higher classification (from the `class` block)
    phylum?: string; class?: string; order?: string; family?: string; genus?: string;
  };
  extant?: boolean;               // Omitted when PBDB has no extant-status opinion.
  occurrence_count?: number;      // noc — number of fossil occurrences
  homonyms?: { taxon_no: number; name: string; rank: TaxonRank; phylum?: string; class?: string; occurrence_count?: number }[];
  range: {                        // FAD/LAD, from the `app` block — each a Ma window:
    first_appearance: { max_ma?: number; min_ma?: number; interval?: string };
    last_appearance:  { max_ma?: number; min_ma?: number; interval?: string };
  };
  children?: TaxonStub[];         // immediate children when show_children=true
  children_offset?: number; children_truncated?: boolean;
}

/** One diversity bin (one geologic interval). */
interface DiversityBin {
  interval: string;               // bin name (e.g. "Cretaceous")
  max_ma: number; min_ma: number; // bin boundaries
  sampled_in_bin: number;         // dsb — taxa with occurrences inside this bin
  implied: number;                // dib — experimental estimate of additional taxa from imprecise identifications
  originations: number;           // X_Ft + X_FL — taxa first appearing in this bin (new FADs + bin-only singletons)
  extinctions: number;            // X_bL + X_FL — taxa last appearing in this bin (LADs + bin-only singletons)
  singletons?: number;            // X_FL — first and last appearances in this bin
  first_through?: number;         // X_Ft — first appearance here, crosses the top
  bottom_last?: number;           // X_bL — crosses the bottom, last appearance here
  range_through: number;          // X_bt — taxa whose range crosses both bin boundaries (present before and after)
  n_occurrences: number;          // noc — total occurrence count in bin
}

/** One interval from the bundled scale or a live PBDB lookup. */
interface Interval {
  interval_no: number;            // int:NNN
  name: string;                   // "Maastrichtian"
  level: string;                  // live scales can use other ranks
  abbrev?: string; scale?: string; // scale name on live results
  max_ma: number;                 // older boundary (e.g. 72.2)
  min_ma: number;                 // younger boundary (e.g. 66.0)
  parent_no?: number;             // containing interval (epoch→period→era→eon)
  color?: string;                 // ICS chart color (e.g. "#FDB462")
}

/** A fossil collection (locality). */
interface Collection {
  collection_no: number;
  collection_name?: string; collection_aka?: string;
  lng?: number; lat?: number;     // modern position
  paleolng?: number; paleolat?: number; paleomodel?: string;
  early_interval?: string; late_interval?: string; max_ma?: number; min_ma?: number;
  formation?: string; geological_group?: string; member?: string;
  lithology?: string;
  secondary_lithology?: string;
  lithology_description?: string; // plain text preserving paragraphs
  environment?: string;           // env block — depositional environment
  cc?: string; state?: string; county?: string;
  n_occs?: number;                // occurrence records in this scope
  n_occs_scope?: 'collection' | 'taxon_filter';
  reference_no?: number;          // primary locality publication
}

/** A bibliographic reference (from `refs/list`, resolved by reference_no). */
interface Reference {
  reference_no: number;
  citation: string;               // PBDB HTML converted to text, entities decoded once
  publication_type?: string; title?: string; year?: string; // year and pages stay strings
  authors?: { first_name?: string; last_name?: string }[];
  editors?: { first_name?: string; last_name?: string }[];
  publication?: string; volume?: string; issue?: string;
  first_page?: string; last_page?: string; publisher?: string; language?: string; doi?: string;
}

type TaxonRank =
  | 'subspecies' | 'species' | 'genus' | 'subgenus' | 'family' | 'order'
  | 'class' | 'phylum' | 'kingdom' | 'unranked clade' | string; // PBDB ranks; widened
```

The service requests readable vocabulary except for taxa, whose compact adapter preserves
matched and accepted identities. Normalizers compute FAD/LAD windows and diversity sums,
omit unspecified-rank markers at every classification level, and convert reference HTML
to plain text once before tool and resource output.

---

## Services

| Service | Responsibility | Key methods |
|---|---|---|
| `PbdbService` (`src/services/pbdb/pbdb-service.ts`) | The PBDB HTTP client. Builds requests with compact taxon vocabulary or `vocab=pbdb` and per-tool `show` blocks, wraps `fetchWithTimeout` + `withRetry`, parses + normalizes compact responses into the `Data Model` types, and carries the envelope metadata — upstream `warnings[]` and the `rowcount` match count — out alongside the records. One method per resource family. `searchOccurrences` returns the normalized page with its envelope metadata (`{ rows, meta }`). `lookupInterval` is the exception to "one method per family" being purely record-shaped: it also resolves the `scale_no` → scale-name directory (a separate `timescales/list` call, cached per process) so an off-international-scale hit is labeled rather than tagged with an opaque number. | `searchOccurrences(filter)`, `getOccurrence(id)`, `getTaxon({name\|taxonNo, showChildren})`, `getDiversity(filter)`, `searchCollections(filter)`, `lookupInterval(name, ctx, alias?)`, `getReferences(referenceNos)` |
| `IntervalIndex` (`src/services/intervals/interval-index.ts`) | In-memory index over the **bundled** geologic time-scale snapshot (PBDB's international scale, `scale_id=1`). Backs the offline half of `paleobiology_list_intervals` — browsing and every international-scale name — with no network call, and provides name↔Ma resolution the other services use to validate/echo temporal filters. Small bounded set (171 intervals) → server-level in-memory index, not a `MirrorService` and not a DataCanvas. **Only PBDB's international scale is bundled** — no `scale` input filter is exposed; the scale identifier and snapshot date are surfaced as `snapshot_version` in the `paleobiology_list_intervals` output so consumers can cite it. The index stays synchronous: the upstream fallback for a name it does not carry lives in the tool handler, which owns the network call and the `source` labeling. | `byName(name)`, `filter(opts)`, `all(level?)`, plus the module-level `filterIntervals(intervals, opts)` the handler reuses on an upstream hit |
| `canvas-accessor` (`src/services/canvas-accessor.ts`) | Module-level canvas accessor wired from `setup(core)`. First occurrence pages with further matches can stage a bounded matching set; dataframe tools query, describe, or drop its table. | `getCanvas()`, `setCanvas(core.canvas)` |

The interval snapshot is a checked-in TypeScript module (`src/services/intervals/time-scale-data.ts`)
derived from PBDB `/intervals/list?scale_id=1`. Loading the 171 records into an index at
startup keeps lookups offline. Refresh the snapshot against PBDB so its boundaries match
the ones PBDB uses for filtering and diversity bins.

**Decision — the snapshot is the default, the network is the fallback.** Bundling all 1,909
intervals across PBDB's 65 scales would keep the tool fully offline but bloat the browse surface
with mostly-regional rows and go stale; documenting the international-only scope would leave the natural
row → lookup chain broken, since occurrence and collection rows routinely report names from the
sub-stage and regional scales. So the snapshot still answers browsing and every name it carries
with no request, and only a name it does not carry at all reaches PBDB. A name the snapshot knows
is resolved before applying `level` or Ma bounds. If those filters exclude every candidate,
return an empty list with the source, snapshot version and a notice listing the names, levels and bounds. The same exclusion rule applies to a live PBDB match.
An unreachable PBDB surfaces as `interval_lookup_unavailable` (retryable), never as
`interval_not_found`: telling an agent a real interval does not exist is worse than telling it
to retry.

---

## Config

`src/config/server-config.ts` — a lazy-parsed Zod schema, separate from framework config, via
`parseEnvConfig` (maps schema paths → env var names so errors name the variable).

| Env Var | Field | Required | Default | Purpose |
|---|---|---|---|---|
| `PBDB_BASE_URL` | `pbdbBaseUrl` | optional | `https://paleobiodb.org/data1.2` | PBDB API base; override for a mirror/proxy or pinned API version. |
| `PBDB_TIMEOUT_MS` | `pbdbTimeoutMs` | optional | `30000` | Per-attempt timeout in milliseconds, limited by the remaining invocation budget. |
| `PBDB_OCEAN_CODES` | `pbdbOceanCodes` | optional | `true` | Include `O1`–`O7` in the advertised and validated `country` syntax. Disable to reject these codes before calling PBDB. |
| `PBDB_MAX_OCCURRENCES` | `pbdbMaxOccurrences` | optional | `1000` | Inline occurrence/collection page cap, applied with the requested limit. Whole-set occurrence acquisition has its separate 50,000-row bound. |
| `PBDB_CLAMP_LIMITS` | `pbdbClampLimits` | optional | `true` | Serve over-ceiling requests at the effective inline cap. When false, validation rejects requests above 10,000. |
| `PALEOBIOLOGY_DATAFRAME_DROP_ENABLED` | `dataframeDropEnabled` | optional | `false` | Set to `true` to list `paleobiology_dataframe_drop` (DataCanvas must also be on). Off by default — the tool registers through `disabledTool()`, so it's absent from `tools/list` unless opted in. The barrel reads only this field at module load (a non-throwing `safeParse`); the full server config is parsed in `setup()`, so a bad value in any server env var fails startup behind the configuration banner. Use `z.stringbool()`, not `z.coerce.boolean()`. |
| `CANVAS_PROVIDER_TYPE` | (framework) | optional | `duckdb` | DataCanvas, defaulted by `src/config/canvas-default.ts` (the entry point's first import, since the tool barrel reads it at load). When `none`, `paleobiology_search_occurrences` returns its inline preview only (no usable `canvas_id`) and the `dataframe_*` tools are left off `tools/list` (shown as disabled on the HTTP landing page). |

No API key — PBDB is keyless. Without `CANVAS_PROVIDER_TYPE=duckdb` the server degrades
gracefully: `paleobiology_search_occurrences` still returns its inline preview and `totalCount`, it
just doesn't emit a usable `canvas_id`, and the `dataframe_*` tools are not listed, so no
client is offered a tool that cannot work; the landing page names the env var to set. (Diversity
and collections never spill, so the canvas flag doesn't affect them at all.)

`@duckdb/node-api` is a regular dependency in `package.json`, installed with the server. The
framework lazy-loads it on the first canvas use, so with the canvas off it is never loaded.

---

## Implementation Order

Each step is independently buildable + testable.

1. **Config + server identity.** `server-config.ts` (Zod schema, env mapping); set
   `createApp()` `name`/`title` to `paleobiology-mcp-server`, add PBDB attribution +
   modern-vs-paleo-coords guidance to `instructions`. Remove echo definitions.
2. **`IntervalIndex` + bundled snapshot.** Generate `src/services/intervals/time-scale-data.ts` from PBDB
   `/intervals/list?scale_id=1` and record the source and retrieval date. Then
   build the index + `paleobiology_list_intervals` (no upstream dep — fastest to land and
   test, and it's the temporal rosetta the rest leans on). Surface `snapshot_version` in the
   tool output.
3. **`PbdbService` core + `paleobiology_get_taxon`.** Request builder with `vocab=pbdb`,
   retry/timeout, normalizer; name→`taxon_no` resolution + FAD/LAD range. This is the
   name-resolution gateway the occurrence/diversity tools depend on.
4. **`paleobiology_search_occurrences`.** The flagship. Occurrence filter (taxon × interval ×
   bbox × environment), modern + paleo coords, inline preview + `totalCount`. Land it *before*
   wiring canvas so the read path is verifiable on its own.
5. **DataCanvas spill + the 3-tool dataframe set.** `canvas-accessor`, wire `setCanvas` in
   `setup()`, add the canvas spill to `paleobiology_search_occurrences` (the only spilling tool).
   Ship `paleobiology_dataframe_query` + `paleobiology_dataframe_describe` together (the
   `canvas_id`-without-query-tool rule), and `paleobiology_dataframe_drop` gated behind
   `PALEOBIOLOGY_DATAFRAME_DROP_ENABLED` (off by default).
6. **`paleobiology_get_diversity`.** Diversity/origination/extinction binning, returned inline
   — a bounded bin set (≤ ~100 geologic intervals), no canvas spill.
7. **`paleobiology_search_collections`.** Locality search + strata/lithology/environment,
   returned paginated inline (`limit`/`offset`, truncation disclosed) — a find-then-drill-in
   index, no canvas spill. Note the `colls/list` `show`-block difference (no `coords`).
8. **Resources.** `paleobiology://occurrence/{occurrence_no}` and
   `paleobiology://taxon/{taxon_no}` over the existing service methods.
9. **Polish.** Tests (incl. a sparse-payload case per tool — PBDB omits paleo-coords,
   `late_interval`, `formation` routinely), `devcheck`, README/metadata, security pass.

---

## Workflow Analysis

**1 · "When and where did Tyrannosaurus live?"**

| # | Tool | Why |
|---|---|---|
| 1 | `paleobiology_get_taxon` (`name: "Tyrannosaurus"`) | Resolve the matched record and accepted identity, confirm rank, and inspect the FAD/LAD range. |
| 2 | `paleobiology_search_occurrences` (`base_id` from step 1’s `accepted_no`) | Map modern and reconstructed coordinates where recorded, alongside formation and interval. |

Carry the accepted ID forward to avoid ambiguity. The agent must not plot a
Cretaceous occurrence on a modern coastline — the output labels modern vs. paleo coords so it
picks the right one.

**2 · "Plot dinosaur genus diversity across the Mesozoic."**

| # | Tool | Why |
|---|---|---|
| 1 | `paleobiology_list_intervals` (`name: "Mesozoic"`) | Use the full 251.902–66 Ma span or pass the named era directly. Rounding the older edge to 251.9 cuts the Triassic. |
| 2 | `paleobiology_get_diversity` (`base_name: "Dinosauria"`, `count: "genera"`, `resolution: "period"`, `max_ma: 251.902`, `min_ma: 66`) | Returns per-period bins with genus counts + origination/extinction, inline — the Mesozoic is ~3 periods (or ~10 epochs / ~30 ages at finer resolution), a bounded bin set that fits the response. |

The bins arrive in one call; the agent reads the curve, the turnover, and the
origination/extinction directly from the inline set. No canvas hop — a diversity series tops
out at the geologic-interval count (≤ ~100 even at age resolution), so it fails the size gate
and is inlined (see Design Decisions: earns-its-keep gate).

**3 · "What fossils have been dug up in Hell Creek, and from what rock?"**

| # | Tool | Why |
|---|---|---|
| 1 | `paleobiology_search_collections` (`formation: "Hell Creek"`, or a bbox + `interval: "Maastrichtian"`) | Localities with strata, lithology, depositional environment, and `n_occs` occurrence records with their count scope. |
| 2 | `paleobiology_search_occurrences` (filtered to a `collection_no` from step 1, or the same bbox+interval) | The actual fauna found together at that locality. |

The hop: a `collection_no` from tool 1's rows scopes tool 2 (each occurrence also carries its
own `collection_no` back-reference).

**4 · The GBIF cross-domain pairing — "Panthera across all of time."** (the headline demo)

| # | Server · Tool | Why |
|---|---|---|
| 1 | `paleobiology_get_taxon` (`name: "Panthera"`) | PBDB's accepted name + fossil range. |
| 2 | `paleobiology_search_occurrences` (`base_name: "Panthera"`) | Fossil (extinct) occurrences — deep-time half of the lineage. |
| 3 | `gbif-biodiversity-mcp-server` · `gbif_match_species` → `gbif_search_occurrences` | Living (extant) occurrences — the modern half. |

PBDB and GBIF use different taxonomic backbones. Reconcile the returned identities before
combining their records; shared name text does not establish a shared taxonomic concept.

---

## Design Decisions

- **Disambiguate at lookup.** A literal name starts one parallel `taxa/list` check with `match_name` and `rel=current`. This keeps historical spellings searchable while returning the current variant of each matched ID, including synonyms. The check is bounded by 1.5 seconds and the configured timeout. Match by taxon ID and discard nested namesake subgenera. Keep the primary answer and flag an incomplete check if the list fails. An ID, qualified name, list or pattern skips the check. Searches can combine homonyms, so callers should resolve an alternative by ID and pass its accepted ID as `base_id`.
- **Select before paging.** PBDB applies `preservation` as `pres`, `id_quality` as `idqual`, and `timerule` to occurrences, staged rows, localities and diversity. Defaults stay off the wire. The modifiers alone cannot start a search. Locality `n_occs` counts all records at a matching locality unless the query includes a clade. With a clade it counts records that also match the modifiers.
- **Locality names.** `collection_name` maps to `coll_match` on both searches and diversity. One substring matches primary and alternate names (`collection_aka`). Commas are literal, `%` matches any sequence and `_` one character. Resolve ambiguous sites through collection search before selecting a single `collection_no` for occurrences.
- **Use complete diversity bins.** PBDB applies the time rule again within each bin and omits partial bins. Compare only the effective window against the bundled scale. Named lists span their outer edges and supersede numeric bounds. A regional or unknown name leaves the cuts unknown. Offer wider bounds and, for empty spans, a finer resolution only if a full subdivision fits. Leave all counters intact because `imprecise_time` can include other exclusions.
- **Retain recorded abundance.** Request the `abund` output block on occurrence lists and single records without filtering unmeasured rows. Nullable `VARCHAR` columns preserve categories, precision and units even if the first measured row falls beyond the preview.

- **6 domain tools, not a PBDB endpoint mirror.** Each tool is a user goal ("when did this
  live", "plot diversity"), not a 1:1 wrap of `/occs/list` etc. The `/taxa/single` +
  `/taxa/list` pair collapses into one `paleobiology_get_taxon` (range + classification +
  children in one call); `/occs/diversity` + `/occs/prevalence` collapse into
  `paleobiology_get_diversity`.
- **Readable vocabulary except where it loses identity.** Taxon lookups use compact records
  because readable by-ID responses can substitute accepted rank for matched rank. The
  adapter preserves both; other endpoints retain `vocab=pbdb`.
- **Formation matching stays upstream-native.** Preserve lists, wildcards and stored suffixes after trimming outer whitespace. A `strat` expression would select different records. A lithology filter can match either rock type. Subtract each value separately, as in `siliciclastic,^sandstone,^mudstone`.
- **Geography.** Normalize code case and whitespace, preserve leading `!` for list exclusion and `^` per subtraction, and report `GB` → `UK` substitutions. Log and count ocean code use once per selection (`paleobiology.search.ocean_code`), even when staging adds a second request. A state or county spelling warning can accompany an accent-insensitive match. Check each spelling separately.
- **Diversity turnover is selected-set evidence.** Originations/extinctions are first/last
  appearances in the selected occurrences. Always disclose possible edge-bin truncation.
  Use PBDB’s boundary-crossing components directly because range-through taxa may lack a sample
  in the bin. Preserve reported zeros. Omit missing components and label them unknown in text.
  Originations and extinctions retain the existing zero contribution for absent components.
  `recent` defaults to false to preserve fossil-only calls; true extends known extant ranges
  to the present but does not resolve other selection-boundary effects.
- **Interval names.** Resolve one name at a time in `list_intervals`. Try the supplied spelling against the snapshot before substituting a whole prefix (`Upper` → `Late`, `Lower` → `Early`, `Mid` → `Middle`). When an alias exists and a live lookup is necessary, request both spellings together and prefer the exact original. Report substitutions even when level or age filters exclude the match.
- **Interval ranges.** The three selection tools substitute prefixes per list or range member unless the snapshot recognizes that spelling. Report substitutions on success and in PBDB parameter errors. Normalize Unicode dashes to hyphens for occurrence, collection and diversity selection only when all endpoints resolve on the bundled scale. Leave whole names and unresolved expressions intact because regional names can contain dashes. Use the same expression for PBDB and the partial-bin check.
- **Interval windows require positive-duration overlap.** A window should not include an
  adjacent stage merely because their boundaries meet. Explicit point queries remain inclusive.
- **Bundle PBDB’s international time scale.** PBDB uses these boundaries to filter occurrences and
  bin diversity. The scale ships as a dated snapshot behind an in-memory index.
  Occurrences/taxa/diversity/collections are live. Chosen over
  `MirrorService` because 171 intervals is far below that tier's ~10⁴-row floor. Every domain
  tool carries `openWorldHint: true` — the interval lookup included, since a name outside the
  bundled scale reaches PBDB; only the canvas-local `dataframe_*` tools are `false`.
- **Preserve both temporal representations and both coordinate systems where recorded.** Label interval names and Ma boundaries, modern coordinates and reconstructed coordinates separately. Missing values remain unknown.
- **Identification and provenance.** Occurrences select `idtype=latest` by default or `orig` for `identification: "original"`. Apply this before paging and staging. `match_name` searches the selected spelling. An empty latest match suggests trying the original. Compare `identified_name` and `name_status` with the accepted name and classification. The resource always reads the latest identification.
- **Publication filters.** `reference_no` maps to `ref_id` on both searches. For occurrences it selects the chosen identification’s publication. For collections it selects the locality’s primary publication. The taxon record cites the publication used to enter the matched name.
- **Taxon details.** Authority, common name, type locality and ecology belong to the matched record. Resolve `type_collection_no` through collection search. Ecology pairs each trait with its own basis, naming a different source group in `inherited_from` when supplied. A missing basis does not establish direct observation.
- **DataCanvas spill for occurrences only — the earns-its-keep gate, applied per tool.** The
  `api-canvas` gate requires **both**: (1) the data is *analytical* — an agent writes
  `SELECT … GROUP BY` over it, not a discovery/search surface of categorical metadata
  (disqualified regardless of row count); and (2) it's *too big to inline* (> ~100 rows).
  Applying it tool by tool:
  - `paleobiology_search_occurrences` — **spills.** Occurrence rows are tabular and analytical
    (count by interval, group by formation/country over large broad-`base_name`
    sets), and broad match sets exceed a requested inline page. Staging covers up to 50,000 rows.
  - `paleobiology_get_diversity` — **inline, no spill.** A diversity curve is a bounded set of
    geologic-interval bins (≤ ~100 even at age resolution), so it fails the size gate. The
    series is analytical, but it fits the response — inline it; the agent reads the curve and
    turnover directly without an SQL round-trip.
  - `paleobiology_search_collections` — **inline, no spill.** Collections are a find-then-
    drill-in locality index (resolve localities in a region → drill into the rock/fauna, or
    chain a `collection_no` into occurrence search), i.e. discovery-shaped categorical
    metadata — disqualified by gate (1) regardless of how many localities match. The
    aggregations that matter (group by formation / environment / interval) live on the
    occurrence rows, which already spill. Returned paginated/capped inline (`limit`/`offset`,
    truncation disclosed) instead.
  - `paleobiology_get_taxon` / `paleobiology_list_intervals` — single record / bounded
    reference list (discovery shape); never spilled.

  Because exactly one tool emits a `canvas_id`, the standardized DataCanvas set still applies:
  `paleobiology_dataframe_query` (mandatory — a `canvas_id` with no query tool is dead output),
  `paleobiology_dataframe_describe` (table/column discovery), and `paleobiology_dataframe_drop`
  (opt-in via `PALEOBIOLOGY_DATAFRAME_DROP_ENABLED`, default off, registered through `disabledTool()` until enabled).
  Canvas presence gates the whole set: with DataCanvas off no tool emits a usable `canvas_id`,
  so listing the trio would only offer calls that always fail.
- **`base_name` (clade-inclusive) is the default taxon filter** for occurrence/diversity/
  collection search. Occurrence search also supports `taxon_name` for a taxon including synonyms and `match_name` for recorded spellings. PBDB's `base_name`
  pulls a taxon and all its descendants, which is what "dinosaur diversity" or "Panthera
  occurrences" almost always means. In `base_name`, commas combine clades and `^` excludes a subgroup. Abbreviations in a genus or species name and the wildcards `.`, `%` and `_` can select one unrelated match in a lookup or combine several in a search. Warn on these patterns in `get_taxon`, `base_name` and `taxon_name`.
- **`base_id` is the same clade filter keyed by id** (PBDB `base_id=txn:<n>`), on all three
  taxon-filtered searches, so the `accepted_no` `paleobiology_get_taxon` resolves has somewhere to
  go instead of the agent re-sending a name string and re-introducing the ambiguity resolution
  removed. `base_name` and `base_id` are mutually exclusive: PBDB rejects the pair with HTTP
  400, but each tool guards it locally (`conflicting_taxon_filter`) so the agent gets a typed
  reason and a tailored recovery hint rather than PBDB's own wording. `paleobiology_get_diversity`'s
  `base_name` is optional as a result — exactly one of the two selectors is required, enforced by
  its `missing_filter` guard. `paleobiology_get_taxon`'s `name` and `taxon_no` follow the same
  rule (`conflicting_selector`), rejected even when both name the same taxon: PBDB answers the
  pair with a 400 the service reads as not-found, so an unguarded pair reported "no such taxon".
- **Blank form fields.** On read-only tools, framework argument repair can drop a rejected
  empty optional field, including a numeric input such as `limit`. An unconstrained string
  accepts a blank on the first parse, so it would still count as a selector.
  `src/mcp-server/tools/blank-as-unset.ts` trims scalar filters and maps empty or
  whitespace-only strings to `undefined` before validation. Defaulted enums then take their
  defaults. The opaque wrapper preserves nonblank `canvas_id` and `table_name` strings
  for validation. Keep number fields unwrapped so the framework can repair numeric strings.
- **Environment.** The broad `envtype` categories are `marine`, `terrestrial` and `freshwater`. Terrestrial and freshwater counts overlap. The recorded depositional environment can be more specific.
- **`paleobiology_` prefix, not `pbdb_`.** The repo name is canonical and self-descriptive;
  `pbdb_` reads as an obscure acronym outside the field (per the naming skill and idea.md).
- **No write tools, no app tools, no prompts in v1.** PBDB is read-only; the workflows are
  read-by-LLM, not viewed-by-human; no recurring interaction pattern justifies a prompt.

---

## Output Design Notes

- **Stage assignments.** Occurrences and diversity report the effective `timerule` even without a window. Use `time_bins` for PBDB stage assignments and `early_interval` for the entered age. Under `overlap`, count individual assignments with `trim(unnest(string_split(time_bins, ',')))` in a subquery before grouping. Leave unassigned occurrences unbinned. Staging preserves `time_bins`, `name_status`, both lithologies and `environment` as nullable `VARCHAR`, `reid_no` as `BIGINT` and classification as JSON.
- **Caller-controlled inline pages.** Occurrence and collection searches return every served
  row on both surfaces. The requested `limit` defaults to 25. The served page is bounded by 10,000 and
  `PBDB_MAX_OCCURRENCES`; no byte budget cuts the page again. Dataframe queries likewise
  return every framework-provided row, preserving its row-cap disclosure and SQL
  `ORDER BY … LIMIT/OFFSET` continuation.
- **Bounded whole-set staging on the first page.** With DataCanvas enabled, an occurrence
  page at offset zero stages when the total exceeds the effective explicit page size. Without an explicit limit, the staging threshold is the lower of 100 and the deployment page cap. This lets a caller page a small result without allocating or replacing a canvas. Staging uses the same filters,
  numeric `limit=50000`, and `offset=0`, independently of the inline page cap. The inline
  page stays unchanged. Staged versus total coverage and upstream warnings come from that
  acquisition's own response; a table is complete only when all matches are staged. Later
  pages, complete pages, empty results, page failures, and canvas-disabled calls acquire no
  canvas and leave any supplied canvas untouched. This avoids repeating whole-set work while paging.
- **One deadline and atomic replacement.** Page acquisition, optional staging acquisition,
  and registration share a 55-second deadline. A staging fetch timeout leaves the page usable and suggests a narrower selection. Temporary availability and rate-limit failures with time remaining suggest retrying the first page. Caller cancellation propagates. Invalid
  canvas IDs and capacity errors stay typed failures. A failed registration cleans up a
  newly minted canvas; on reuse, the provider transaction preserves the previous committed
  table. By default, staging targets `occurrences_<canvas_id>` with hyphens replaced by
  underscores. An explicit `table_name` must pass the canvas identifier pattern and reserved-word
  check before acquisition. Distinct names coexist. Reusing a name replaces only that table
  atomically, ignoring case. Drop takes its current spelling and leaves the canvas slot occupied.
  An inline-only success with an explicit name says the table was not staged.
- **Truncation disclosure, driven by the real total.** Both list searches send `rowcount` and
  read `records_found`, so `ctx.enrich.total(n)` carries the upstream match count and the
  partial-set disclosure names the exact remainder. Collections are truncated when
  `offset + shown < records_found` — the page-filled heuristic it replaces falsely flagged a
  final page that happened to fill `limit`. Occurrences page on the same arithmetic and name
  the next offset (`Showing occurrences N–M of TOTAL. Advance offset to M for the next page.`)
  via `ctx.enrich.notice(...)`; the "raise limit" hint is appended only when `limit` — not the
  server-wide cap — is the binding constraint and there is headroom below
  10,000. A configured page cap is disclosed. Both reach `structuredContent` and `content[]`, so neither client
  surface treats a slice as complete.
- **Response validation.** A successful PBDB response must contain a records array. Occurrence and collection list responses must include a nonnegative safe-integer `records_found`. A malformed success is retried as an upstream failure. It cannot establish an empty match set or a missing citation.
- **Interval precedence.** Occurrence, collection and diversity searches preserve the named interval result when numeric bounds accompany it. Their notices identify each supplied bound that PBDB ignored.
- **An empty page past the end is a paging fault, not a filter fault.** Both list searches
  detect `offset >= records_found` on a zero-row page and say so (`Offset N is past the end of
  the TOTAL matching …`) instead of advising the agent to widen filters that did match.
- **The child list is a page, and says so.** `show_children` uses the remaining taxon lookup budget to return at most 200 immediate
  children per call. PBDB's `taxa/list` reports `records_found` as min(limit, true_total) —
  unlike `occs/list`/`colls/list`, where it is the real, paging-independent count — so
  `rowcount` cannot disclose a clipped child list, and the exact total costs a second
  `limit=0` request on every call. The service over-fetches ONE row instead: 201 requested,
  the extra dropped, `children_truncated` set when it came back. That keeps `show_children` at
  one upstream request while `children_truncated` + `children_offset` give the agent both the
  disclosure and the path to the rest — an exact child count it does not need in order to page.
- **Warnings ride the success path.** PBDB answers HTTP 200 with `warnings[]` when it could
  not apply part of a query — and for an unrecognized `lithology` it returns the FULL
  UNFILTERED set, so a dropped warning reads as a genuine match. `parseEnvelope` carries
  `warnings[]` out alongside the records (`errors[]` stays a thrown NotFound — it arrives
  *instead of* a result, warnings *alongside* one), and the three list searches compose them
  into their `notice` enrichment. Occurrence search deduplicates raw page and staging warnings in first-seen order before attaching guidance. This is also what separates an unmatched taxon name from a
  valid query with zero overlap: both return zero rows, only the warning tells them apart.
  When PBDB instead refuses the query (HTTP 400), the warnings lead the `pbdb_invalid_parameter`
  message ahead of `errors[]`: an unknown interval is named only in the warning (`Unknown
  interval 'Foobarian'`), and a lone unknown `lithology` leaves `errors[]` naming only
  `all_records`, a parameter no tool exposes.
- **`format()` parity.** Each tool's `format()` renders every output field as structured
  markdown (interval + Ma, modern + paleo coords, formation, accepted vs identified name) so
  `content[]`-only clients (Claude Desktop) see the same data as `structuredContent` clients
  (Claude Code). Agent-facing context (empty-result notices, the parsed filter, totals,
  attribution) goes in the `enrichment` block, not hand-authored into `format()` text.
- **Preserve uncertainty; never fabricate.** PBDB sparsely populates paleo-coords,
  `late_interval`, `formation`, `lithology`, and `environment`. The normalizer leaves them
  absent (not zero/empty-string defaults) and `format()` omits them rather than inventing — a
  missing paleo-coordinate is "unknown", not "0,0". Required-vs-optional in the output schema
  is set against this real sparsity (every geology/paleo field is optional).
- **Attribution.** Tool enrichment and resource payloads carry the PBDB source and CC0 designation. Resolve each recorded `reference_no` with `paleobiology_get_references` for the full citation.
- **Locality ID batches.** Deduplicate up to 10,000 input IDs in first-seen order. Page PBDB's locality rows for the first 1,000 distinct IDs before submitting `remaining_collection_nos` with the same filters at offset 0. Known IDs excluded by another filter and unattempted IDs are distinct from explicitly reported unknowns.
- **References resolve in batches, misses are results.** `refs/list` answers many IDs in one
  request. The tool resolves the first 500 distinct IDs and hands back unattempted IDs in
  `remaining_reference_nos`, preserving first-occurrence input order. `refs/list` silently omits unknown ids and returns hits in
  author order, so the service rebuilds request order and diffs out `not_found` — an expected
  miss on an id resolver is data. `citation`
  is PBDB's formatted string converted from HTML to text with one entity decode; years and
  pages stay strings (`"viii"`). Literal comparisons, ampersands, and line breaks survive;
  Markdown rendering escapes literal markup without decoding entities a second time.

---

## Error Contract

The read tools mostly let the framework's auto-classification handle failures (a PBDB 5xx →
`ServiceUnavailable`, a malformed bbox → `ValidationError`). These domain failure modes warrant
typed contract entries:

| Tool | `reason` | code | when | recovery |
|---|---|---|---|---|
| Both searches and `paleobiology_get_diversity` | `time_limit_exceeded` | `Timeout` | PBDB timed out fetching a requested page or curve. Not retryable unchanged. | Narrow the search by interval, region or a lower-rank clade. |
| `paleobiology_get_taxon`, `paleobiology_get_references` and all three data resources | `time_limit_exceeded` | `Timeout` | PBDB timed out during a required read, including requested children. Retryable. | Retry the same lookup later when PBDB is responding. |
| `paleobiology://occurrence/{occurrence_no}` | `occurrence_not_found` | `NotFound` | No matching occurrence. | Run `paleobiology_search_occurrences` to obtain a valid occurrence_no, then retry. |
| `paleobiology://taxon/{taxon_no}` | `taxon_not_found` | `NotFound` | No matching taxon. | Run `paleobiology_get_taxon` by name to obtain a valid taxon_no, then retry. |
| `paleobiology_get_taxon` | `taxon_not_found` | `NotFound` | Name/`taxon_no` resolves to no PBDB taxon. | "If searching by name: check the spelling or try a higher rank (genus → family). If searching by taxon_no: re-run `paleobiology_get_taxon` by name to obtain a valid integer." |
| `paleobiology_get_taxon` | `missing_selector` | `InvalidParams` | Neither `name` nor `taxon_no` was provided. | "Provide either a taxon name or a positive integer `taxon_no` to identify the taxon." |
| `paleobiology_get_taxon` | `conflicting_selector` | `InvalidParams` | Both `name` and `taxon_no` were provided, whether or not they agree. | "Send `taxon_no` alone when the id is already resolved, or `name` alone when working from a name — drop the other and retry." |
| `paleobiology://occurrence/{occurrence_no}` | `invalid_occurrence_no` | `ValidationError` | The ID is zero or exceeds the safe integer range. | Use a positive occurrence_no returned by paleobiology_search_occurrences. |
| `paleobiology://taxon/{taxon_no}` | `invalid_taxon_no` | `ValidationError` | The ID is zero or exceeds the safe integer range. | Use a positive taxon_no returned by paleobiology_get_taxon. |
| `paleobiology://reference/{reference_no}` | `reference_not_found` | `NotFound` | No PBDB reference has the given `reference_no`. (The `paleobiology_get_references` tool reports misses in `not_found` instead.) | "Take a reference_no from paleobiology_get_taxon, paleobiology_search_occurrences or paleobiology_search_collections, then retry." |
| `paleobiology_list_intervals` | `interval_not_found` | `NotFound` | The input contains no name or more than one distinct name after splitting a comma list or a named interval is in neither the bundled international scale nor a PBDB lookup across the other scales. | "Check the spelling, call `paleobiology_list_intervals` without a name to browse the international scale, or query by `min_ma`/`max_ma` instead." |
| `paleobiology_list_intervals` | `interval_lookup_unavailable` | `ServiceUnavailable` | The name is outside the bundled scale and PBDB could not be reached to check the others. Retryable. | "Retry in a moment; meanwhile any international-scale name still resolves offline, as does a `min_ma`/`max_ma` query." |
| `paleobiology_list_intervals` | `inverted_ma_range` | `InvalidParams` | `max_ma` is below `min_ma`. Equal bounds stay valid — a point in time. | "Set `max_ma` to the older bound and `min_ma` to the younger one, so `max_ma` is at least `min_ma`." |
| `paleobiology_search_occurrences` | `conflicting_taxon_filter` | `InvalidParams` | Multiple taxon selectors. | Choose one of `base_name`, `base_id`, `taxon_name` or `match_name`. |
| `paleobiology_get_diversity` / `_search_collections` | `conflicting_taxon_filter` | `InvalidParams` | Both `base_name` and `base_id` were supplied. | "Send `base_id` alone when the taxon id is already resolved, or `base_name` alone when working from a name." |
| `paleobiology_get_diversity` | `missing_filter` | `InvalidParams` | Neither `base_name` nor `base_id` was supplied. | "Provide a clade-inclusive `base_name`, or a `base_id` resolved with `paleobiology_get_taxon`." |
| `paleobiology_search_occurrences` / `_get_diversity` / `_search_collections` | `pbdb_invalid_parameter` | `InvalidParams` | PBDB refused a filter value it could not use (HTTP 400), e.g. an unknown interval. Thrown by the service; the message carries PBDB's `warnings[]` then `errors[]`. | "Correct the value PBDB named — confirm an interval with `paleobiology_list_intervals` or a taxon with `paleobiology_get_taxon` — or replace that filter with another one, then retry." |
| `paleobiology_dataframe_query` / `_describe` / `_drop` | `canvas_disabled` | `ServiceUnavailable` | `CANVAS_PROVIDER_TYPE` is not `duckdb`, so no canvas exists. A defensive guard: with the canvas off these tools are not listed. | "Set `CANVAS_PROVIDER_TYPE=duckdb` (and install `@duckdb/node-api`) to enable SQL over staged results." |
| `paleobiology_dataframe_drop` | `canvas_not_found` | `NotFound` | The ID names no live canvas. | There is nothing left to drop for this ID. Check that you copied the canvas_id exactly. The canvas may have expired or been reclaimed. |
| `paleobiology_search_occurrences` | `canvas_capacity_exhausted` | `RateLimited` | A first-page spill needs a new canvas but the tenant canvas cap is reached. Retryable. | "Pass a canvas_id you already hold, choosing a distinct table_name to keep prior results, or narrow the matching set until it fits in the requested page." |

(`paleobiology_dataframe_query` additionally surfaces the canvas layer's own `missing_table` /
`invalid_sql` errors — re-stage the data or fix the named column, respectively — but those are
raised by the framework's canvas primitive, not declared here.)

Both searches require a selector (`missing_filter`). Identification, preservation, identification quality, time rule and paging alone cannot select rows. Both searches and diversity reject a lone longitude edge (`incomplete_bbox`) and paired bounds with `min_ma >= max_ma` (`inverted_ma_range`). A lone latitude edge is valid. Empty match sets return a notice with the supplied filters.

---

## Known Limitations

- **PBDB taxonomy is opinionated** and can differ from GBIF's backbone — names won't always
  reconcile 1:1 in the cross-domain pairing. The `identified_name` vs `accepted_name` split
  surfaces this, but an agent comparing the two databases must reconcile manually.
- **Paleo-coordinates are model-dependent.** They come from a plate-tectonic reconstruction
  (`paleomodel`, e.g. `gplates`); different models place a point differently. The output
  carries the model name so the figure isn't treated as ground truth.
- **Sparse fields are the norm,** not the exception. Many occurrences lack paleo-coords,
  formation, or a `late_interval`; many collections lack lithology or environment. Coverage is
  uneven across taxa, time, and geography (well-studied clades and regions dominate).
- **Sampling bias is inherent to the fossil record.** Diversity counts reflect *sampled*
  diversity, skewed by collection effort, rock availability, and research attention — not true
  past diversity. The tool returns sampled-in-bin + range-through counts; interpretation is
  the agent's.
- **Snapshot freshness.** Refresh from PBDB’s `scale_id=1` when its boundaries change and record
  the retrieval date so callers can cite the boundaries used.
- **Temporary canvases.** On unauthenticated HTTP deployments at capacity, a new canvas can reclaim the least recently used canvas after ten idle minutes. For `canvas_not_found` on a read, repeat the occurrence search and use the returned handle.
- **Page and staging bounds.** Inline occurrence/collection pages serve up to 10,000 rows,
  subject to `PBDB_MAX_OCCURRENCES`. Whole-set occurrence staging stops at 50,000 and reports
  partial coverage when more matches exist. Page through with `limit`/`offset` or narrow the
  matching set before aggregating. Collections are paged inline and never staged.
- **The exact immediate-child count is not available.** `show_children` discloses whether more
  children remain, not how many — PBDB's `taxa/list` has no paging-independent total, and the
  only source of one is an extra request per call. Page with `children_offset` until
  `children_truncated` is false to enumerate them.
- **No canvas on Cloudflare Workers.** DuckDB has no V8-isolate build, so the spill path and
  `dataframe_*` tools are unavailable on a Workers deployment (the search tools still return
  inline previews). Node/Bun only for the analytical surface.

---

## v1 Scope vs. Deferred

**Ships in v1**

- 6 domain tools: `paleobiology_search_occurrences`, `paleobiology_get_taxon`,
  `paleobiology_get_diversity`, `paleobiology_list_intervals`,
  `paleobiology_search_collections`, `paleobiology_get_references`.
- The standardized 3-tool DataCanvas set, listed only when DataCanvas is on:
  `paleobiology_dataframe_query` + `paleobiology_dataframe_describe`, and
  `paleobiology_dataframe_drop` (also opt-in via `PALEOBIOLOGY_DATAFRAME_DROP_ENABLED`,
  default off).
- 3 resources: `paleobiology://occurrence/{occurrence_no}`,
  `paleobiology://taxon/{taxon_no}`, `paleobiology://reference/{reference_no}`.
- `vocab=pbdb` normalization; modern + paleo coords; named-interval ↔ Ma echoing; bundled PBDB international
  time-scale snapshot; PBDB attribution; DataCanvas spill for `paleobiology_search_occurrences`
  only (diversity + collections return inline per the earns-its-keep gate); graceful
  degradation when canvas is disabled.

**Deferred**

- A `fossil_vs_living` **prompt** scaffolding the GBIF cross-domain comparison (Workflow #4).
- `macrostrat` integration (rock units / geologic column for a locality) — a separate future
  server idea.md names.
- `MirrorService`-backed local PBDB mirror — only if live-query latency or rate-limit pressure
  proves it's needed (PBDB is responsive today; not warranted yet).
- Paleo-map image rendering / static-asset map tiles — out of scope; we return paleo-coords as
  numbers.
- Specimen-level / measurement data, query-driven bibliographies (`occs/refs`, `colls/refs`,
  `taxa/refs`), and `/strata/list` as its own tool (strata are surfaced inline on
  collections in v1) — additive later if demand warrants.
- An optional `nameContains` MCP-side filter on intervals — the snapshot is small and
  `paleobiology_list_intervals` already filters by name/Ma/level; not needed in v1.
