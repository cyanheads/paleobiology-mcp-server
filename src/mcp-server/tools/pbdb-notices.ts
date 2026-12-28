/**
 * @fileoverview Shared notice text for PBDB's non-fatal `warnings[]` channel.
 *
 * PBDB reports a filter value it could not resolve in `warnings[]` and still
 * answers HTTP 200 with a result set. For `lithology` that result set is the FULL
 * UNFILTERED one — an unrecognized value is dropped from the query rather than
 * matching nothing — so a discarded warning turns "your filter was ignored" into
 * something indistinguishable from a genuine match. For a taxon name it is what
 * separates "that name is a typo" from "valid query, nothing overlapped".
 *
 * The three list searches compose this into their `notice` enrichment; every tool
 * that emits a notice writes it through {@link emitNotice}. Warnings are guidance
 * on a SUCCESSFUL call — never an error.
 * @module mcp-server/tools/pbdb-notices
 */

import type { SearchInput } from '@/mcp-server/tools/occurrence-selection.js';
import type { OccurrenceSelection } from '@/services/pbdb/types.js';

/**
 * Preserve PBDB's warning text. An unresolved value can yield no matches or
 * leave the other selectors in force, depending on the filter.
 * The framework quotes each notice line when rendering the content[] trailer.
 * Returns `undefined` when there is nothing to disclose, so it composes away.
 */
export function ignoredFilterNotice(warnings: string[] | undefined): string | undefined {
  if (!warnings || warnings.length === 0) return;
  const places: string[] = [];
  const other: string[] = [];
  for (const warning of warnings) {
    const spelling =
      /^Field '(?:state|county)': the values? '/.test(warning) &&
      (warning.endsWith("' was not found in the database") ||
        warning.endsWith("' were not found in the database"));
    (spelling ? places : other).push(warning);
  }
  return joinNotices(
    places.length
      ? `PBDB spelling warning: ${places.join('; ')}. A place may still match despite accent differences. Check each spelling separately.`
      : undefined,
    other.length
      ? `PBDB could not use part of this query: ${other.join('; ')}. Correct or remove the named value before interpreting the result.`
      : undefined,
  );
}

/** PBDB accepts a period as a wildcard in either the genus or the epithet. */
export function taxonPatternNotice(name: string | undefined, mode: 'lookup' | 'search') {
  if (!name || !/[.%_]/.test(name)) return;
  return mode === 'lookup'
    ? 'PBDB can interpret this name as a pattern and select one match among unrelated taxa. Use a full literal name or taxon_no.'
    : 'PBDB can interpret this name as a pattern and combine unrelated taxa. Use a full literal name.';
}

/** Keep caller spellings available even after converting filters to PBDB parameters. */
export function normalizedSelectorNotice(input: SearchInput, filter: OccurrenceSelection) {
  return joinNotices(
    taxonPatternNotice(input.base_name ?? input.taxon_name, 'search'),
    input.country !== filter.country
      ? `Mapped GB to UK in country: ${input.country} → ${filter.country}.`
      : undefined,
    filter.intervalAliasNotice,
  );
}

/** Disclose numeric age bounds PBDB ignores when a named interval is supplied. */
export function intervalPrecedenceNotice(input: {
  interval?: string | undefined;
  max_ma?: number | undefined;
  min_ma?: number | undefined;
}): string | undefined {
  if (!input.interval) return undefined;
  const bounds: string[] = [];
  if (input.max_ma != null) bounds.push(`max_ma=${input.max_ma}`);
  if (input.min_ma != null) bounds.push(`min_ma=${input.min_ma}`);
  return bounds.length
    ? `PBDB's interval takes precedence over ${bounds.join(' and ')}.`
    : undefined;
}

/** Join the present notice fragments into one string (the enrichment holds a single notice). */
export function joinNotices(...parts: (string | undefined)[]): string {
  return parts.filter((p): p is string => Boolean(p)).join(' ');
}

/** The slice of `ctx` a notice is written to — satisfied by both the loose and typed `enrich`. */
type NoticeSink = { enrich: { notice: (text: string) => void } };

/**
 * Write the composed notice, skipping the call when no fragment is present —
 * `ctx.enrich.notice('')` would publish an empty field. Every notice branch goes
 * through here so an ignored-filter disclosure cannot be dropped by a branch that
 * forgot to re-emit it.
 */
export function emitNotice(ctx: NoticeSink, ...parts: (string | undefined)[]): void {
  const text = joinNotices(...parts);
  if (text) ctx.enrich.notice(text);
}
