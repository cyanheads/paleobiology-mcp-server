<div align="center">
  <h1>@cyanheads/paleobiology-mcp-server</h1>
  <p><b>Search fossil occurrences, resolve taxon fossil ranges, plot diversity through deep time, and look up the geologic time scale via MCP. STDIO or Streamable HTTP.</b>
  <div>9 Tools • 3 Data Resources • 1 Skill</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.7.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/paleobiology-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/paleobiology-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/paleobiology-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0%2B-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/paleobiology-mcp-server/releases/latest/download/paleobiology-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22paleobiology-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fpaleobiology-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://paleobiology.caseyjhand.com/mcp](https://paleobiology.caseyjhand.com/mcp)

</div>

---

## Overview

Fossil biodiversity over the Paleobiology Database (PBDB), spanning roughly 540 million years. Resolve taxon fossil ranges, search fossil occurrences and collections by taxon, geologic time, and location, and plot diversity through deep time.

### Tools

| Tool | Description |
|:---|:---|
| `paleobiology_search_occurrences` | Search fossil occurrences by taxon, geologic time, geography, and depositional environment. Rows distinguish modern and paleo coordinates where available; with DataCanvas on, broad results spill to a canvas for SQL. |
| `paleobiology_get_taxon` | Resolve a taxon by name or `taxon_no` to matched and accepted identities, status, classification, and FAD/LAD range. |
| `paleobiology_get_diversity` | Compute a diversity / origination / extinction curve for a clade across geologic time. |
| `paleobiology_list_intervals` | Look up the geologic time scale — named intervals ↔ absolute Ma boundaries. |
| `paleobiology_search_collections` | Find fossil collections (localities) by area, geologic time, formation, and lithology. |
| `paleobiology_get_references` | Resolve the `reference_no` on occurrence, collection, and matched taxon records to full citations — authors, year, title, publication, pages, DOI. |
| `paleobiology_dataframe_query` | Run a read-only SQL `SELECT` over occurrence sets staged on a DataCanvas. Listed only when DataCanvas is on. |
| `paleobiology_dataframe_describe` | List the tables and columns staged on a DataCanvas. Listed only when DataCanvas is on. |
| `paleobiology_dataframe_drop` | Drop a single staged table to free memory before its TTL expires. Opt-in; also needs DataCanvas. |

### Resources

| Resource | Description |
|:---|:---|
| `paleobiology://occurrence/{occurrence_no}` | One fossil occurrence with full detail — modern + paleo coordinates, classification, strata, locality. |
| `paleobiology://taxon/{taxon_no}` | One taxon record with its fossil range and classification. |
| `paleobiology://reference/{reference_no}` | One bibliographic reference — the formatted citation plus its structured fields. |

All resource data is also reachable via tools — the resources mirror a single-record read of `paleobiology_search_occurrences` / `paleobiology_get_taxon` / `paleobiology_get_references` for clients that surface resources. Tool-only clients lose nothing.

---

## Capability reference

### `paleobiology_search_occurrences` <sub>tool</sub>

- Recorded abundance comes through as independent strings `abund_value` and `abund_unit`. Occurrence 3472 in collection 332 has `25` and `%-specimens`. Occurrence 3468 has neither. Both remain in the result.
- Supply a taxon, time, geography, formation, lithology, environment, `collection_no`, `collection_name` or `reference_no` filter. Choose at most one taxon selector. `base_name` and `base_id` select clades, `taxon_name` includes synonyms and `match_name` searches recorded spellings. Page with `limit` (default 25) and `offset`. Requests above the inline cap return a notice. Every served row appears on both surfaces.
- `identification` defaults to `"latest"`. For historical spellings try `{"match_name":"Laelaps incrassatus","identification":"original"}`. The chosen identification determines `identified_name`, its publication (`reference_no`) and any `reid_no` and `name_status`. The mode alone cannot select records.
- `time_bins` gives PBDB’s stage assignments within the selected window. The entered interval can be more precise. For example, occurrence 139242 records Late Campanian and falls in the Campanian stage. A row can also carry `lithology`, `secondary_lithology` and the detailed `environment`.
- Returns modern and paleo coordinates, named intervals and Ma ages, strata, and higher classification, with `totalCount` for PBDB's true match count. Errors: `missing_filter`, `conflicting_taxon_filter`, `incomplete_bbox`, `inverted_ma_range`, and `pbdb_invalid_parameter` (with PBDB's reason) for a value PBDB cannot use
- With DataCanvas on and `limit` omitted, the first page stages up to 50,000 matching occurrences when the total exceeds the smaller of 100 and the deployment page cap. An explicit `limit` triggers staging when more matches remain beyond the first page. The page stays inline. The notice reports staged versus total coverage and lists distinct PBDB warnings from both requests, page first.
- To compare searches, give each a different `table_name` and pass the first result’s `canvas_id` to the second. Call `paleobiology_dataframe_describe` with that ID before querying both tables. Reusing a name, even with different capitalization, atomically replaces just that table. Omitting the name targets `occurrences_<canvas_id>` with hyphens replaced by underscores.
- On unauthenticated HTTP deployments at capacity, a new canvas can replace the least recently used canvas after 10 idle minutes. If a query returns `canvas_not_found`, repeat the occurrence search to stage the data again.
- A `table_name` alone cannot trigger staging. Later pages and complete pages leave the canvas untouched. If a named search returns no handle, check the notice before using an older table. At the canvas cap, reuse a canvas or narrow the search to fit one page.
- The page and optional staging share 55 seconds. A page timeout raises `time_limit_exceeded`. A staging timeout returns the inline page without a handle. Narrow either search by interval, region or clade. A temporary service or rate-limit failure during staging leaves the page available for a later retry. Caller cancellation propagates.

---

### `paleobiology_get_taxon` <sub>tool</sub>

- Resolve by `name` or `taxon_no` to the matched record's name, rank, classification, parent, occurrence count, and FAD/LAD range in Ma. Accepted identity (`accepted_no`, `accepted_name`, `accepted_rank`) and PBDB's taxonomic status are separate; use `accepted_no` as `base_id` for an accepted-clade search
- When recorded, `reference_no` identifies the publication used to enter the matched name. Resolve it with `paleobiology_get_references`.
- PBDB may supply `authority`, `common_name`, `type_collection_no` and `ecology` for the matched record. Follow the type locality with `paleobiology_search_collections`, for example `{"collection_no":[49005]}` for *Tyrannosaurus rex*. Each trait can name its own source group in `inherited_from`.
- A literal name lookup checks for `homonyms` in parallel and reports each alternative’s current name and rank. For example, `Ficus` can refer to gastropods or figs. Resolve the alternative’s `taxon_no` before using its `accepted_no` as `base_id`, or qualify the name as `Plantae:Ficus`. A notice flags incomplete checks. IDs, qualified names, lists and patterns skip the check.
- `extant` is present only when PBDB records a status. The text response labels a missing status as unknown.
- `show_children` adds up to 200 immediate child taxa per call; `children_truncated` and `children_offset` say whether and where to continue
- Typed errors: `taxon_not_found`, `missing_selector`, `conflicting_selector` when both `name` and `taxon_no` are sent

---

### `paleobiology_get_diversity` <sub>tool</sub>

- Supply one clade selector (`base_name` or `base_id`). For non-avian dinosaurs use `{"base_name":"Dinosauria^Aves","interval":"Mesozoic","resolution":"period"}`. Narrow by time, `collection_name`, `country`, `state`, `county`, `formation`, `lithology`, `environment` or a geographic bounding box. Choose `count` (`genera`, `species`, `families`) and `resolution` (`period`, `epoch`, `age`). The default is genera by period.
- `implied` is PBDB’s experimental estimate of additional distinct taxa from imprecise identifications. `range_through` counts taxa crossing both bin boundaries and defaults to zero when PBDB omits X_bt.
- For turnover, `singletons` first and last appear in the bin, `first_through` first appear there and cross the younger boundary, and `bottom_last` cross the older boundary and last appear there. These three fields distinguish a reported zero from a missing count. Origination and extinction totals treat missing components as zero.
- Returns bins oldest-first and reports PBDB’s available counts of occurrences scanned, binned, or skipped. `timerule` controls age assignment (`major` by default, `contain`, or `overlap`). Under `overlap`, one occurrence can contribute to several bins
- PBDB omits partial bins. The notice names cut bins on the bundled scale and suggests wider bounds. For Frasnian alone use `resolution: "age"` to fit a bin inside the span. Partial bins are one possible contributor to `imprecise_time`.
- Originations and extinctions are first/last appearances in the selected data, not established biological events. Notices identify possible truncation at the oldest and youngest bins. `recent: true` extends known extant ranges to the present; the default is `false`
- Typed errors: `missing_filter`, `conflicting_taxon_filter`, `incomplete_bbox`, `inverted_ma_range`, `pbdb_invalid_parameter` for a value PBDB cannot use (an unknown interval)

---

### `paleobiology_list_intervals` <sub>tool</sub>

- Filter by `name`, a `min_ma`/`max_ma` overlap window, or `level` (`eon`, `era`, `period`, `epoch`, `age`); omit filters to browse the bundled PBDB international scale (`scale_id=1`). Nonzero and single-bound windows require positive-duration overlap; an explicit equal-bound point includes both intervals meeting there
- Returns interval rank, Ma boundaries, `parent_no`, and an upstream `scale` where available. `source` (`bundled_ics` / `pbdb_upstream`) and `snapshot_version` identify the source; names outside the snapshot use PBDB.
- Look up one name at a time. Leading `Upper`, `Lower` and `Mid` can resolve to `Late`, `Early` and `Middle`. Check the notice for substitutions.
- If the level or age window excludes every match for a known name, the result is empty. The notice lists the matching intervals, levels and age bounds so you can adjust the filters.
- Typed errors: `interval_not_found` for an unmatched name; retryable `interval_lookup_unavailable` when PBDB cannot resolve a name outside the snapshot; `inverted_ma_range` when `max_ma` is below `min_ma`

---

### `paleobiology_search_collections` <sub>tool</sub>

- Search by taxon, time, place, formation, lithology, environment, `collection_name`, `reference_no` or `collection_no` (up to 10,000 input IDs). Each call attempts the first 1,000 distinct IDs. Page that batch with `limit` (default 25) and `offset`, then submit `remaining_collection_nos` with the same filters and offset 0. A notice discloses any page cap applied.
- `collection_name` matches a substring of the primary name or `collection_aka`. A comma stays literal. `%` and `_` are wildcards. The same pattern can select several sites on both searches and diversity. The collection’s `reference_no` selects its primary publication, which may differ from the publication for a fossil identification.
- Returns modern coordinates and, when recorded, paleo coordinates and their reconstruction model, plus age, strata, primary and secondary lithology, description, and environment. `n_occs_scope` identifies the count basis. With a clade, `taxon_filter` counts occurrences matching that clade and the supplied modifiers. Otherwise `collection` counts the whole locality, even when only some occurrences match. Pass `collection_no` to `paleobiology_search_occurrences` for the fauna at that locality
- Typed errors: `missing_filter`, `conflicting_taxon_filter`, `incomplete_bbox`, `inverted_ma_range`, `pbdb_invalid_parameter` for a value PBDB cannot use (an unknown interval, or an unknown lithology sent as the only filter)

---

### `paleobiology_get_references` <sub>tool</sub>

- Pass a nonempty list of positive integer `reference_nos` from occurrence, collection, or matched taxon records; the first 500 distinct IDs resolve in one PBDB request, and the rest come back in `remaining_reference_nos` for the next call
- Returns references in request order: `citation`, `title`, and `publication` converted from PBDB HTML to plain text with one entity decode, plus `year`, `authors`, `editors`, `volume`, `issue`, pages, `publisher`, `language`, and `doi` where recorded
- Ids PBDB has no reference for land in `not_found` with a notice — a miss is a result, not an error

---

### `paleobiology_dataframe_query` <sub>tool</sub>

- Runs read-only SQL against occurrence sets staged by `paleobiology_search_occurrences`. Use the returned `table_name` in `SELECT`, `SHOW`, or `DESCRIBE`. Use `range()` or `generate_series()` with constant arguments to build bins or fill gaps.
- The `classification` column is JSON — roll up by rank with `json_extract_string(classification, '$.family')` (also `$.phylum`, `$.class`, `$.order`, `$.genus`)
- `abund_value` and `abund_unit` are nullable `VARCHAR` columns. Filter to one compatible unit before applying `TRY_CAST(abund_value AS DOUBLE)`. Categories such as `dominant` have no numeric equivalent.
- Staged rows include the same identification, setting and stage fields as the page. Missing values are SQL `NULL`. For `overlap`, split `time_bins` on commas and trim each stage before grouping. One occurrence can contribute several assignments.
- Use a static source such as `histogram('main.fossils', occurrence_no)` for a staged table named `fossils`. For a fully qualified name, use the identifier `memory.main.fossils` without string quotes. These rules also apply to `histogram_values`.
- Returns every row supplied by the canvas query. `truncated: true` means `row_count` stopped at the framework's row cap; use a stable `ORDER BY` with SQL `LIMIT/OFFSET` to continue
- Listed only when DataCanvas is on (`CANVAS_PROVIDER_TYPE=duckdb`)

---

### `paleobiology_dataframe_describe` <sub>tool</sub>

- Lists staged tables with row counts, column names, normalized types, exact DuckDB types (`engine_type`), and nullability. Call before `paleobiology_dataframe_query` to discover identifiers.
- Listed only when DataCanvas is on (`CANVAS_PROVIDER_TYPE=duckdb`)

---

### `paleobiology_dataframe_drop` <sub>tool</sub>

- Drops one staged table by `canvas_id` + `table_name` to free memory before its TTL expires; dropping a nonexistent table returns `dropped: false`, not an error. Use the current spelling from `paleobiology_dataframe_describe`. Dropping a table leaves the canvas slot occupied.
- Opt-in — needs DataCanvas on and `PALEOBIOLOGY_DATAFRAME_DROP_ENABLED=true`
- `canvas_not_found` means no live canvas has that ID. Check the ID before retrying a drop.

---

### `paleobiology://occurrence/{occurrence_no}` <sub>resource</sub>

- Path param `occurrence_no` is a positive decimal integer up to `9007199254740991` (leading zeros allowed), from `paleobiology_search_occurrences` output
- Returns the latest identification and its publication, accepted name, age, stage assignments under PBDB’s default rule, modern and paleo coordinates, strata, locality, setting and abundance where available, plus PBDB attribution. For original identifications use `paleobiology_search_occurrences`.
- Zero and unsafe integers fail locally with `invalid_occurrence_no`. A valid ID missing from PBDB returns `occurrence_not_found`.

---

### `paleobiology://taxon/{taxon_no}` <sub>resource</sub>

- Path param `taxon_no` is a positive decimal integer up to `9007199254740991` (leading zeros allowed), from `paleobiology_get_taxon` or an occurrence's `accepted_no`
- Mirrors `paleobiology_get_taxon` by ID — matched and accepted identities, status, authority, common name, type locality, ecology, classification, parent, FAD/LAD range — plus an `attribution` field naming PBDB and CC0 1.0
- Zero and unsafe integers fail locally with `invalid_taxon_no`. A valid ID missing from PBDB returns `taxon_not_found`.

---

### `paleobiology://reference/{reference_no}` <sub>resource</sub>

- Path param `reference_no` is a bare positive integer (regex-validated), from an occurrence, collection, or matched taxon record
- Returns the same record as one `paleobiology_get_references` entry plus an `attribution` field naming PBDB and CC0 1.0
- Typed error: `reference_not_found`

---

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

PBDB-specific:

- Type-safe client for the Paleobiology Database (PBDB) REST API. Most endpoints use readable `vocab=pbdb`; taxon endpoints use compact records to preserve matched rank separately from accepted rank
- PBDB international time-scale snapshot (`scale_id=1`, captured 2026-11-21) — `paleobiology_list_intervals` resolves the international scale's named intervals ↔ absolute Ma boundaries with no network call, falling back to a PBDB lookup for sub-stage and regional names
- DataCanvas spill for broad occurrence queries (on by default; `CANVAS_PROVIDER_TYPE=none` turns it off): an inline preview plus a staged table queryable with read-only SQL (count by interval, group by formation/country, roll up by family from the `classification` JSON column)
- No auth, no API key — PBDB is fully open (`MCP_AUTH_MODE` defaults to `none`)
- Diversity counts reflect sampling and collection effort, not true past diversity

Agent-friendly output:

- Two coordinate systems on occurrence rows where recorded — modern lng/lat and paleo lng/lat, distinctly labeled, so an agent never plots a deep-time fossil on a modern coastline
- Both temporal representations on every age — the named interval **and** its Ma boundaries
- Provenance where recorded: `reference_no` for `paleobiology_get_references`, plus PBDB attribution on tools and resources
- Sparse upstream fields (paleo-coords, formation, `late_interval`) are omitted rather than zeroed

Scalar text filters trim surrounding whitespace. Occurrence, collection, and diversity searches use `interval` in preference to numeric age bounds and identify ignored bounds in the notice. A comma list or range spans the oldest through youngest named intervals, including any gaps. For names on the bundled international scale, `Givetian–Famennian` and `Givetian-Famennian` select the same span. The same prefix substitutions as interval lookup apply to each name, including `Upper Jurassic–Lower Cretaceous`.

Use comma-separated country or continent codes. `GB` maps to `UK` with a notice. Ocean codes `O1`–`O7` are enabled by default. A leading `!` excludes a list. Each `^` subtracts one code. Pair `state` with `country`, and `county` with both. A spelling warning may accompany a match despite accent differences. Check each value separately.

Formation filters preserve stored names, lists and wildcards. Keep “Formation” or “Member” when present in the stored name. For `lithology`, write `siliciclastic,^sandstone,^mudstone` to subtract both values. A locality can still match through a second rock type. The broad `terrestrial` and `freshwater` categories overlap, so adding their counts can double-count records.

All three tools accept clade lists (`Tyrannosauridae,Ceratopsidae`) and subgroup exclusions (`Dinosauria^Aves`) in `base_name`. Use `base_id` for one resolved clade. A homonym, abbreviated name (`T. rex`, `Canis l.`) or wildcard (`.`, `%`, `_`) can combine taxa in searches or select a single match in `paleobiology_get_taxon`. Resolve one full name or ID at a time and check the lineage.

| Shared modifier | What PBDB selects |
|:---|:---|
| `preservation` | A nonempty array drawn from `regular`, `form`, `ichno`. Omit it to include all three. |
| `id_quality` | `certain`, `genus_certain`, `uncertain`, or `new` for identifications marked as new taxa. Omit it to include all qualities. |
| `timerule` | How much of an occurrence’s age range must fall inside the time window. Choose `contain` for all of it, `major` (default) for more than half, or `overlap` for any positive overlap. The rule also controls occurrence stage assignments and diversity bins, even without a time window. |

These modifiers refine a search and apply before paging and staging. Each search still needs a selector such as a clade.

PBDB calls share a 55-second budget per invocation, including retries, body reads and dependent requests. For `time_limit_exceeded`, narrow searches and diversity by clade, time or region. Retry taxon, citation and single-resource lookups later. A failed live interval lookup returns `interval_lookup_unavailable`. The bundled scale remains available offline.

The bundled [paleobiology-guide](./skills/paleobiology-guide/SKILL.md) covers identifier chaining, coverage checks, sampled turnover, and citation workflows. It ships with plugins, npm, Docker, and MCPB, and is served through MCP skill resources.

---

## Getting started

Connect to the hosted instance:

```sh
claude mcp add --transport http paleobiology-mcp-server https://paleobiology.caseyjhand.com/mcp
```

Or run it locally:

```sh
claude mcp add paleobiology-mcp-server -- npx -y @cyanheads/paleobiology-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "paleobiology-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/paleobiology-mcp-server"]
    }
  }
}
```

PBDB is keyless. For Docker or a source build, see [Running the server](#running-the-server).

SQL over large occurrence sets is on by default (the `@duckdb/node-api` peer dep ships in `dependencies`). With `CANVAS_PROVIDER_TYPE=none`, `paleobiology_search_occurrences` still returns its complete requested page, and the `paleobiology_dataframe_*` tools are left off `tools/list` (the HTTP landing page shows them as disabled, with the setting that enables them).

## Configuration

All variables are optional — the server runs with no configuration against the public PBDB API.

| Variable | Description | Default |
|:---------|:------------|:--------|
| `PBDB_BASE_URL` | Paleobiology Database API base. Override for a mirror/proxy or pinned API version. | `https://paleobiodb.org/data1.2` |
| `PBDB_TIMEOUT_MS` | Timeout per PBDB attempt in milliseconds, bounded by the remaining invocation budget. | `30000` |
| `PBDB_OCEAN_CODES` | Accept `O1`–`O7` in `country`. Disabling this leaves `GB` normalization in effect. | `true` |
| `PBDB_MAX_OCCURRENCES` | Rows served per inline occurrence or collection page, up to 10,000. Whole-set staging has a separate 50,000-row bound. | `1000` |
| `PBDB_CLAMP_LIMITS` | Serve a capped page when a request exceeds 10,000. Set to `false` to reject those requests during validation. | `true` |
| `CANVAS_PROVIDER_TYPE` | DataCanvas spill path and the `paleobiology_dataframe_*` tools. `none` disables both. | `duckdb` |
| `PALEOBIOLOGY_DATAFRAME_DROP_ENABLED` | Enable `paleobiology_dataframe_drop` (DataCanvas must also be on). | `false` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | Port for HTTP server. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Auth mode: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (RFC 5424). | `info` |
| `OTEL_ENABLED` | Enable [OpenTelemetry instrumentation](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry) (spans, metrics, completion logs). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Base OTLP URL for traces and metrics. Logs require their own endpoint. | unset |
| `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` | Enable OTLP log export to this exact URL. | unset |
| `LOG_TOOL_FAILURE_PAYLOADS` | Log failed tool arguments and results, with key-name redaction; secrets in free-form values remain. | `false` |
| `LOG_TOOL_FAILURE_PAYLOAD_MAX_BYTES` | UTF-8 byte cap per logged payload. | `16384` |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+). No API key is required.

```sh
git clone https://github.com/cyanheads/paleobiology-mcp-server.git
cd paleobiology-mcp-server
bun install
cp .env.example .env # optional overrides
```

- **Build and run:**

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:stdio
  # or
  bun run start:http
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck   # Lint, format, typecheck, security
  bun run test       # Vitest test suite
  bun run lint:mcp   # Validate MCP definitions against spec
  ```

### Docker

```sh
docker run --rm -p 3010:3010 ghcr.io/cyanheads/paleobiology-mcp-server:latest
```

The image defaults to HTTP transport, stateless session mode, and logs to `/var/log/paleobiology-mcp-server`. For stdio in an MCP client, use `"command": "docker"` and `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/paleobiology-mcp-server:latest"]`. Build locally with `docker build -t paleobiology-mcp-server .`; OpenTelemetry peers are installed unless built with `--build-arg OTEL_ENABLED=false`.

## Project structure

| Directory | Purpose |
|:----------|:--------|
| `src/index.ts` | `createApp()` entry point — registers tools/resources and inits services. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`). |
| `src/mcp-server/resources` | Resource definitions (`*.resource.ts`). |
| `src/services/pbdb` | Paleobiology Database HTTP client, normalization, and domain types. |
| `src/services/intervals` | In-memory index over the bundled PBDB international geologic time-scale snapshot. |
| `tests/` | Unit and integration tests mirroring `src/`. |

## Development guide

See [`CLAUDE.md`/`AGENTS.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for request-scoped logging, `ctx.state` for tenant-scoped storage
- Register new tools and resources via the barrels in `src/mcp-server/*/definitions/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields (a missing paleo-coordinate is "unknown", not `0,0`)

## Data attribution

The [Paleobiology Database](https://paleobiodb.org) releases data under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Cite PBDB and the source publications when reporting results. See the [PBDB User Guide, §1.6.4](https://escholarship.org/content/qt9gg7n69f/qt9gg7n69f.pdf#page=6).

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](LICENSE) for details.
