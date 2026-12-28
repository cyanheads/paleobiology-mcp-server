---
name: paleobiology-guide
description: Use paleobiology_* tools to investigate fossil assemblages, compare sampled diversity through geologic time, or aggregate staged occurrences. Follow taxon identity, filter-warning, coverage, and turnover gates before drawing conclusions.
license: Apache-2.0
metadata:
  author: cyanheads
  version: "1.5"
---

## Scope

Use the Paleobiology Database for recorded fossil occurrences, fossil localities, taxonomic ranges, and sampled diversity. It does not establish true historical abundance or reconstruct phylogenies. Living distributions require a separate source; reconcile names independently rather than carrying PBDB identifiers into another database.

## Identifiers

- `paleobiology_get_taxon` returns the matched record's `taxon_no` and its accepted identity separately. Use `accepted_no` for accepted-clade searches; retain the matched identifier when discussing the queried record. A status does not necessarily mean synonymy. Its optional `reference_no` cites the matched name entry. Consult that publication for the name and an occurrence’s reference for the fossil observation.
- Follow `type_collection_no` to the type locality with `paleobiology_search_collections`, for example `{"collection_no":[49005]}`. Keep the matched record’s authority and common name with it. Cite `inherited_from` separately for each ecological trait. Its absence alone does not establish a direct observation.
- Occurrence rows supply `occurrence_no`, accepted taxon `accepted_no`, and, when recorded, `collection_no` and `reference_no`. Collections also supply collection and reference identifiers. Use these returned integers rather than guessing IDs from names.
- `paleobiology_search_occurrences` issues `canvas_id` and a table name when staging succeeds. These identify temporary analytical data, not PBDB records.

## Gates

- Read filter warnings before interpreting rows. PBDB can ignore a selector. A `state` or `county` spelling warning can also accompany a match because of accents. Check each spelling alone before discarding a locality. `GB` maps to `UK`. Ocean codes `O1`–`O7` depend on the deployment.
- Check the lineage before carrying a name across searches. `Ficus` can combine snails and figs. For figs, qualify the lookup as `Plantae:Ficus` or resolve the fig entry from `homonyms` by its `taxon_no`. Pass that lookup’s `accepted_no` as `base_id`. An incomplete name check leaves other matches unknown.
- Use full names. `T. rex`, `Tyr. rex`, `Canis l.` and the wildcards `.`, `%` and `_` can match unrelated taxa. A lookup can pick one and a search can combine several. Resolve one name or ID at a time before combining clades in `base_name` (`Tyrannosauridae,Ceratopsidae`) or excluding a subgroup (`Dinosauria^Aves` under PBDB’s classification).
- Check page and staged coverage before reporting an aggregate as the whole match set. Inline rows and staged rows can cover different amounts of data. A table capped at 50,000 occurrences is partial when more matches exist.
- Interpret diversity originations and extinctions as first and last appearances in the selected data. Inspect boundary notices: the oldest and youngest bins can reflect truncated ranges. Extant-range extension is opt-in (`recent` defaults to false); enabling it does not remove other selection-boundary effects.
- Before calling a taxon extinct, distinguish its sampled last appearance from a biological extinction event and inspect its extant status. An unknown extant status leaves that question open. Before comparing richness, hold rank, time bins, time rule, and geographic and environmental selection consistent. Compare the reported number scanned with the binned total. Under `overlap` a single occurrence can contribute to several bins. Treat missing summary counts as unreported.
- Use stored formation names. Pass their spelling, lists, and wildcard expressions unchanged; do not automatically strip “Formation”, “Group”, “Member”, or abbreviations. A zero match can reflect a name mismatch rather than an empty fauna.
- Do not equate an empty page beyond the reported total with absence. Follow paging guidance and examine the actual filtered match set. Missing classification is unknown, not a separate taxon or evidence that a rank is absent.

## Core chain

Resolve the lineage with `paleobiology_get_taxon`, inspect the matched and accepted identities, then carry the accepted identifier into the relevant clade search. Ground unfamiliar interval names with `paleobiology_list_intervals`. Choose occurrences for specimen-set records and their spatial/stratigraphic context; choose `paleobiology_get_diversity` for PBDB's binned sampled-taxon series.

## Workflows

**Locality and fauna.** To find a named site, search `collection_name` and compare the returned primary name and `collection_aka` with the locality you intended. The same substring can match several sites. From occurrence rows, collect distinct `collection_no` values and send them as an array to `paleobiology_search_collections` for locality, rock, and reconstruction context. Finish paging the attempted IDs before submitting `remaining_collection_nos` with the same filters and offset 0. To find the fauna at one locality, pass its single `collection_no` to `paleobiology_search_occurrences`. Pair state names with a country and county names with a state and country. An empty result can reflect missing locality metadata. For an entire named formation's assemblage, search occurrences by formation directly rather than treating one locality as representative. Keep collection counts, occurrence counts, and distinct accepted-taxon counts separate.

Check both `lithology` and `secondary_lithology`. A site can match through either. In `siliciclastic,^sandstone,^mudstone`, each `^` subtracts one rock type. The detailed `environment` can differ from the broad filter name. Do not sum `terrestrial` and `freshwater` counts because their scope overlaps.

**Time windows.** Look up a single name at a time. Confirm substitutions such as `Upper Jurassic` → `Late Jurassic`, `Lower Cretaceous` → `Early Cretaceous` and `Mid Jurassic` → `Middle Jurassic` in the notice. Use a named interval or numeric bounds on occurrence, locality, and diversity searches. A range or comma list includes the intervening time. Run separate calls for disjoint windows. If interval lookup reports a match excluded by level or age, retry with the name alone. A named interval overrides numeric bounds. Interval lookup returns intervals with positive-duration overlap for a nonzero-width window; an explicit point query includes intervals meeting at that point. Do not turn a boundary lookup into an extra full stage in an analysis. Preserve the returned interval source and snapshot version when citing chronology.

**Comparing a curve with occurrence records.** Carry the same `preservation`, `id_quality`, and `timerule` into both requests. Select `preservation: ["regular"]` to exclude trace and form taxa. At a locality without a clade filter, `n_occs` still counts the whole collection. Use occurrence search for the number matching the modifiers. PBDB drops partial diversity bins under every rule. Widen a cut window to the reported edges or choose a finer resolution that fits, such as `age` for Frasnian. When replacing a named window with Ma bounds, remove `interval`. A nonzero `imprecise_time` can persist even at aligned edges.

Group stage assignments using `time_bins` instead of the entered `early_interval`. The time rule affects assignments even without a window. Under `overlap`, split on commas and trim each stage before counting. Leave rows without assignments unbinned. Check window edges, skipped identifications and staging coverage before comparing these counts with an `age` curve.

**Turnover.** Use `first_through`, `bottom_last` and `singletons` directly. If a required count is missing, leave the estimate unknown. Origination and extinction totals treat missing components as zero. When PBDB omits X_bt, `range_through` also defaults to zero. Verify a zero against PBDB before relying on it. A taxon can cross both boundaries without a sample in the bin, so subtracting from `sampled_in_bin` can give a wrong count.

**Recorded names.** `match_name` searches the latest identification by default. Try `{"match_name":"Laelaps incrassatus","identification":"original"}` for the first recorded spelling. `taxon_name` also includes synonyms. Keep `reid_no`, `name_status` and `reference_no` with the selected identification. The occurrence resource always reports the latest. Use `base_id` for the accepted clade when comparing the same lithology across occurrences, localities and diversity.

**Canvas analysis.** With `limit` omitted, automatic staging starts above 100 matches or the deployment page cap, whichever is lower. To stage a smaller set for SQL, request an explicit first-page `limit` below the match count. Staging reads up to 50,000 matching rows from the beginning of the same filtered set. The inline page remains the requested page; later-offset and complete-page calls do not acquire another whole set. If optional staging is unavailable, use the disclosed inline page and pagination rather than assuming a usable canvas exists.

Call `paleobiology_dataframe_describe` with the returned `canvas_id` for table and column names before writing SQL, then `paleobiology_dataframe_query` with a read-only query. To compare two selections, stage the first with a distinct `table_name`, then pass its `canvas_id` and a different name to the second search. Check that both calls returned a handle and compare their coverage notices before joining the tables. Reusing a name, including a case variant, replaces that table. Omitting the name targets the generated default table. If `paleobiology_dataframe_drop` is available, use the current spelling from the table list. Reacquire the source data after the canvas expires.

If the page or staging fetch times out, narrow by interval, region or a lower-rank clade. A returned page without a handle still supports paging. After a failed replacement, a reused canvas can contain the previous result. For a taxon, reference or single-record timeout, retry the lookup later.

**Abundance.** Compare measurements within a locality and unit. In collection 332, occurrence 3472 records 25 percent of specimens. Treat `%-specimens` as a percentage, keep ranks and categories separate, and leave missing values unknown. Filter SQL rows by `abund_unit` before converting `abund_value` with `TRY_CAST`. Report the share of measured rows alongside the calculation.

Use the described JSON classification column for rank rollups, keeping missing ranks visible as unknown. Counting occurrence rows measures recorded occurrences; counting distinct accepted identifiers measures distinct recorded taxa, not PBDB's diversity estimator. When query results are truncated, use a count query for the exact cardinality and a stable order with SQL pagination to retrieve rows.

**Citations.** To trace a paper back to fossils, filter occurrences by `reference_no`. For occurrence 139292, the latest identification cites 4218 and the original cites 4205. A collection search by reference finds the locality’s primary publication, which can differ. Collect distinct reference identifiers from the evidence rows and resolve them with `paleobiology_get_references`. Each call attempts the first 500 distinct IDs; continue with `remaining_reference_nos` until exhausted, and retain `not_found` separately from unattempted identifiers. Cite the resolved publications for claims they support, alongside the Paleobiology Database attribution.
