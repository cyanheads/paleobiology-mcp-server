---
name: paleobiology-guide
description: Use paleobiology_* tools to investigate fossil assemblages, compare sampled diversity through geologic time, or aggregate staged occurrences. Follow taxon identity, filter-warning, coverage, and turnover gates before drawing conclusions.
license: Apache-2.0
metadata:
  author: cyanheads
  version: "1.3"
---

## Scope

Use the Paleobiology Database for recorded fossil occurrences, fossil localities, taxonomic ranges, and sampled diversity. It does not establish true historical abundance or reconstruct phylogenies. Living distributions require a separate source; reconcile names independently rather than carrying PBDB identifiers into another database.

## Identifiers

- `paleobiology_get_taxon` returns the matched record's `taxon_no` and its accepted identity separately. Use `accepted_no` for accepted-clade searches; retain the matched identifier when discussing the queried record. A status does not necessarily mean synonymy. Its optional `reference_no` cites the matched name entry. Consult that publication for the name and an occurrence’s reference for the fossil observation.
- Occurrence rows supply `occurrence_no`, accepted taxon `accepted_no`, and, when recorded, `collection_no` and `reference_no`. Collections also supply collection and reference identifiers. Use these returned integers rather than guessing IDs from names.
- `paleobiology_search_occurrences` issues `canvas_id` and a table name when staging succeeds. These identify temporary analytical data, not PBDB records.

## Gates

- Read filter-warning notices before treating a result as evidence for the requested scope. PBDB can return rows while ignoring an unrecognized selector; correct the selector before drawing a filtered conclusion.
- Check the lineage before carrying a name across searches. `Ficus` can combine snails and figs. For figs, qualify the lookup as `Plantae:Ficus` or resolve the fig entry from `homonyms` by its `taxon_no`. Pass that lookup’s `accepted_no` as `base_id`. An incomplete name check leaves other matches unknown.
- Check page and staged coverage before reporting an aggregate as the whole match set. Inline rows and staged rows can cover different amounts of data. A table capped at 50,000 occurrences is partial when more matches exist.
- Interpret diversity originations and extinctions as first and last appearances in the selected data. Inspect boundary notices: the oldest and youngest bins can reflect truncated ranges. Extant-range extension is opt-in (`recent` defaults to false); enabling it does not remove other selection-boundary effects.
- Before calling a taxon extinct, distinguish its sampled last appearance from a biological extinction event and inspect its extant status. An unknown extant status leaves that question open. Before comparing richness, hold rank, time bins, time rule, and geographic and environmental selection consistent. Compare the reported number scanned with the binned total. Under `overlap` a single occurrence can contribute to several bins. Treat missing summary counts as unreported.
- Use stored formation names. Pass their spelling, lists, and wildcard expressions unchanged; do not automatically strip “Formation”, “Group”, “Member”, or abbreviations. A zero match can reflect a name mismatch rather than an empty fauna.
- Do not equate an empty page beyond the reported total with absence. Follow paging guidance and examine the actual filtered match set. Missing classification is unknown, not a separate taxon or evidence that a rank is absent.

## Core chain

Resolve the lineage with `paleobiology_get_taxon`, inspect the matched and accepted identities, then carry the accepted identifier into the relevant clade search. Ground unfamiliar interval names with `paleobiology_list_intervals`. Choose occurrences for specimen-set records and their spatial/stratigraphic context; choose `paleobiology_get_diversity` for PBDB's binned sampled-taxon series.

## Workflows

**Locality and fauna.** From occurrence rows, collect distinct `collection_no` values and send them as an array to `paleobiology_search_collections` for locality, rock, and reconstruction context. Finish paging the attempted IDs before submitting `remaining_collection_nos` with the same filters and offset 0. To find the fauna at one locality, pass its single `collection_no` to `paleobiology_search_occurrences`. Pair state names with a country and county names with a state and country. An empty result can reflect missing locality metadata. For an entire named formation's assemblage, search occurrences by formation directly rather than treating one locality as representative. Keep collection counts, occurrence counts, and distinct accepted-taxon counts separate.

**Time windows.** Use a named interval or numeric bounds on occurrence, locality, and diversity searches. If you supply both, PBDB applies the named interval. Interval lookup returns intervals with positive-duration overlap for a nonzero-width window; an explicit point query includes intervals meeting at that point. Do not turn a boundary lookup into an extra full stage in an analysis. Preserve the returned interval source and snapshot version when citing chronology.

**Comparing a curve with occurrence records.** Carry the same `preservation`, `id_quality`, and `timerule` into both requests. Select `preservation: ["regular"]` to exclude trace and form taxa. At a locality without a clade filter, `n_occs` still counts the whole collection. Use occurrence search for the number matching the modifiers. PBDB drops partial diversity bins under every rule. Widen a cut window to the reported edges or choose a finer resolution that fits, such as `age` for Frasnian. When replacing a named window with Ma bounds, remove `interval`. A nonzero `imprecise_time` can persist even at aligned edges.

**Recorded names.** For a historical spelling, use `match_name` on occurrence search. `taxon_name` also includes synonyms. Use `base_id` for the accepted clade when comparing the same lithology across occurrences, localities, and diversity.

**Canvas analysis.** With `limit` omitted, automatic staging starts above 100 matches or the deployment page cap, whichever is lower. To stage a smaller set for SQL, request an explicit first-page `limit` below the match count. Staging reads up to 50,000 matching rows from the beginning of the same filtered set. The inline page remains the requested page; later-offset and complete-page calls do not acquire another whole set. If optional staging is unavailable, use the disclosed inline page and pagination rather than assuming a usable canvas exists.

Call `paleobiology_dataframe_describe` with the returned `canvas_id` for table and column names before writing SQL, then `paleobiology_dataframe_query` with a read-only query. Passing the same `canvas_id` to another staging search replaces its occurrence table; it does not append or preserve a second result beside it. The table expires with the canvas, so reacquire the source data after expiry.

If the page or staging fetch times out, narrow by interval, region or a lower-rank clade. A returned page without a handle still supports paging. After a failed replacement, a reused canvas can contain the previous result.

**Abundance.** Compare measurements within a locality and unit. In collection 332, occurrence 3472 records 25 percent of specimens. Treat `%-specimens` as a percentage, keep ranks and categories separate, and leave missing values unknown. Filter SQL rows by `abund_unit` before converting `abund_value` with `TRY_CAST`. Report the share of measured rows alongside the calculation.

Use the described JSON classification column for rank rollups, keeping missing ranks visible as unknown. Counting occurrence rows measures recorded occurrences; counting distinct accepted identifiers measures distinct recorded taxa, not PBDB's diversity estimator. When query results are truncated, use a count query for the exact cardinality and a stable order with SQL pagination to retrieve rows.

**Citations.** Collect distinct reference identifiers from the evidence rows and resolve them with `paleobiology_get_references`. Each call attempts the first 500 distinct IDs; continue with `remaining_reference_nos` until exhausted, and retain `not_found` separately from unattempted identifiers. Cite the resolved publications for claims they support, alongside the Paleobiology Database attribution.
