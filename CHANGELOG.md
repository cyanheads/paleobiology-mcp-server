# Changelog

All notable changes to this project. Each entry links to its full per-version file in [changelog/](changelog/).

## [0.7.0](changelog/0.7.x/0.7.0.md) — 2026-12-27 · ⚠️ Breaking

Compare original and latest fossil identifications, find the records behind a publication and group occurrences by stage and depositional setting.

## [0.6.3](changelog/0.6.x/0.6.3.md) — 2026-12-19

Compare fossil searches in SQL on one canvas. Diversity bins now show the counts behind first and last appearances.

## [0.6.2](changelog/0.6.x/0.6.2.md) — 2026-12-12

Fossil searches can use the same filters as diversity curves. Taxon lookups flag shared names, and occurrence records include abundance when available.

## [0.6.1](changelog/0.6.x/0.6.1.md) — 2026-11-28

Fossil searches page at 25 rows by default and add recorded-name matching, locality detail, and taxon citations.

## [0.6.0](changelog/0.6.x/0.6.0.md) — 2026-11-21 · ⚠️ Breaking

Filter fossil searches by recorded locality and see how PBDB bins occurrences for diversity.

## [0.5.0](changelog/0.5.x/0.5.0.md) — 2026-11-01 · ⚠️ Breaking

Fossil record identity and bounded occurrence analysis

## [0.4.0](changelog/0.4.x/0.4.0.md) — 2026-10-15

Adds paleobiology_get_references and a paleobiology://reference/{reference_no} resource to resolve reference_no values to citations; bounds search and dataframe responses by serialized size; treats blank optional inputs as unset; lists the dataframe tools only when DataCanvas is on.

## [0.3.7](changelog/0.3.x/0.3.7.md) — 2026-10-03

Preserves fractional ages, coordinates, and sparse fields in staged occurrences; adopts mcp-ts-core 0.13.11 and refreshes container and registry launch metadata.

## [0.3.6](changelog/0.3.x/0.3.6.md) — 2026-09-19

Adopts @cyanheads/mcp-ts-core ^0.13.6 — declared stateless sessionMode, CanvasIdSchema-validated canvas_id inputs, and info-severity not-found errors.

## [0.3.5](changelog/0.3.x/0.3.5.md) — 2026-08-24

Adopts @cyanheads/mcp-ts-core ^0.12.3 and MCP SDK v2 — HTTP serves protocol revision 2026-07-28, tool arguments reject undeclared keys, and the advertised outputSchema declares the error envelope.

## [0.3.4](changelog/0.3.x/0.3.4.md) — 2026-07-30

paleobiology_list_intervals falls back to a live PBDB lookup for sub-stage and regional interval names the bundled ICS snapshot does not carry, labeling each answer with its source and time scale.

## [0.3.3](changelog/0.3.x/0.3.3.md) — 2026-07-30

search_occurrences gains offset paging with exact next-page notices; search_occurrences, search_collections, and get_diversity accept base_id as a clade filter alongside base_name; get_taxon's show_children pages past 200 with children_offset/children_truncated.

## [0.3.2](changelog/0.3.x/0.3.2.md) — 2026-07-30

search_occurrences, search_collections, and get_diversity surface PBDB's warnings[] instead of discarding them; both list searches send rowcount so totalCount and truncation reflect the true upstream match count rather than a page-filled guess.

## [0.3.1](changelog/0.3.x/0.3.1.md) — 2026-07-30

search_occurrences, search_collections, and get_diversity reject invalid bounding boxes and inverted Ma ranges before querying PBDB; occurrence rows and get_taxon gain classification and CC BY attribution; canvas_id is returned only on an actual spill; list_intervals sorts filtered results oldest-first.

## [0.3.0](changelog/0.3.x/0.3.0.md) — 2026-06-28

paleobiology_search_occurrences gains a collection_no drilldown filter (PBDB coll_id); the DataCanvas spill now discloses a capped page honestly instead of claiming the full set; and both search tools reject filterless calls with a typed missing_filter error before any PBDB request.

## [0.2.0](changelog/0.2.x/0.2.0.md) — 2026-06-27 · ⚠️ Breaking

Taxon resource now returns FAD/LAD at the top level (breaking — was wrapped in range{}), matching paleobiology_get_taxon; diversity bins ordered oldest-first; always-present taxon and diversity-bin fields marked required.

## [0.1.1](changelog/0.1.x/0.1.1.md) — 2026-06-25

Initial release — fossil occurrences, taxon ranges, diversity through deep time, the geologic time scale, and fossil localities over the Paleobiology Database (PBDB), with optional DataCanvas SQL over staged occurrence sets.
