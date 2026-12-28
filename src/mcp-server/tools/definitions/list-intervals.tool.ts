/**
 * @fileoverview paleobiology_list_intervals — the geologic time scale lookup.
 * Translates named intervals ↔ absolute Ma boundaries. Browsing and every name
 * on the bundled PBDB international-scale snapshot are answered offline; a name
 * the snapshot does not carry (PBDB's sub-stage and regional scales) costs one
 * upstream lookup, and the result names which source answered.
 * @module mcp-server/tools/definitions/list-intervals.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset } from '@/mcp-server/tools/blank-as-unset.js';
import { oneLine } from '@/mcp-server/tools/one-line.js';
import { emitNotice } from '@/mcp-server/tools/pbdb-notices.js';
import {
  filterIntervals,
  getIntervalIndex,
  type IntervalFilters,
  intervalAlias,
} from '@/services/intervals/interval-index.js';
import { getPbdbService } from '@/services/pbdb/pbdb-service.js';
import type { Interval } from '@/services/pbdb/types.js';

const LEVELS = ['eon', 'era', 'period', 'epoch', 'age'] as const;

/** Which source answered a lookup — the bundled snapshot, or a live PBDB call. */
const SOURCES = ['bundled_ics', 'pbdb_upstream'] as const;
type Source = (typeof SOURCES)[number];

const IntervalSchema = z
  .object({
    interval_no: z.number().int().describe('PBDB interval id for this geologic interval.'),
    name: z.string().describe('Interval name, e.g. "Maastrichtian" or "Late Maastrichtian".'),
    level: z
      .string()
      .describe(
        'Rank of the interval in its time scale. The international scale uses eon > era > period > epoch > age (finest); other PBDB scales also use subepoch, subage, zone, subzone, chron, subchron, and bin.',
      ),
    max_ma: z.number().describe('Older (bottom) boundary in millions of years ago.'),
    min_ma: z.number().describe('Younger (top) boundary in millions of years ago.'),
    parent_no: z
      .number()
      .int()
      .optional()
      .describe('PBDB id of the containing interval (epoch→period→era→eon). Omitted at the top.'),
    abbrev: z
      .string()
      .optional()
      .describe('Standard abbreviation (e.g. "K" for Cretaceous), when defined.'),
    color: z.string().optional().describe('PBDB chart hex color for this interval, when defined.'),
    scale: z
      .string()
      .optional()
      .describe(
        'The PBDB time scale carrying this interval, e.g. "Mesozoic Subages" or "North American Land Mammal Ages". Present only on an interval resolved upstream — every bundled interval is on the international scale, which snapshot_version names.',
      ),
  })
  .describe('A geologic time interval with its rank, Ma boundaries, and parent.');

export const listIntervalsTool = tool('paleobiology_list_intervals', {
  title: 'paleobiology-mcp-server: list geologic intervals',
  description:
    'Look up the geologic time scale — eons, eras, periods, epochs, and ages with their absolute-age boundaries in millions of years (Ma) and nesting. This is the reference that grounds every temporal filter on the other tools and translates a named interval like "Late Cretaceous" to its 100.5–66.0 Ma boundaries (and back). Filter by a name substring, a Ma range (overlap match), and/or a level; call with no filters to browse the full scale. Browsing and every name on the bundled PBDB international-scale snapshot are answered offline. A name the snapshot does not carry — the sub-stage and regional names that occurrence and collection rows report, such as "Late Maastrichtian" or "Lancian" — costs one PBDB lookup across its other time scales; the response names which source answered and which scale the interval belongs to.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    name: blankAsUnset(z.string().optional()).describe(
      'One name, e.g. "Jurassic". Case-insensitive substring on the bundled international scale, exact match on other PBDB scales. Upper, Lower and Mid can stand for Late, Early and Middle.',
    ),
    min_ma: z
      .number()
      .nonnegative()
      .optional()
      .describe(
        'Younger bound of an age window (Ma); intervals must overlap by more than a boundary point, including when only one bound is supplied. Equal min_ma and max_ma select all intervals containing that point, including their boundaries.',
      ),
    max_ma: z
      .number()
      .nonnegative()
      .optional()
      .describe(
        'Older bound of an age window (Ma); intervals must overlap by more than a boundary point, including when only one bound is supplied. Must be at least min_ma when both are supplied; equal bounds include all intervals containing that point, including their boundaries.',
      ),
    level: blankAsUnset(z.enum(LEVELS).optional()).describe(
      'Restrict to one rank of the international scale: eon, era, period, epoch, or age (finest). Browsing is bounded to that scale, so the sub-stage and regional ranks are not selectable here.',
    ),
  }),
  output: z.object({
    intervals: z
      .array(IntervalSchema)
      .describe('Matching geologic intervals, sorted oldest-first.'),
    source: z
      .enum(SOURCES)
      .describe(
        'Which source answered: "bundled_ics" for the offline international-scale snapshot, "pbdb_upstream" for a name resolved live against PBDB\'s other time scales.',
      ),
    snapshot_version: z
      .string()
      .describe('PBDB scale identifier and capture date of the bundled time scale, for citation.'),
  }),
  enrichment: {
    totalCount: z.number().describe('Number of intervals matched by the filters.'),
    notice: z
      .string()
      .optional()
      .describe('Interval substitutions and guidance when no interval matched the filters.'),
  },
  errors: [
    {
      reason: 'interval_not_found',
      code: JsonRpcErrorCode.NotFound,
      // An interval name that matches nothing is an ordinary answer on a lookup
      // tool, not an incident — unlike interval_lookup_unavailable below, which is
      // a real upstream fault and keeps the default error level.
      severity: 'info',
      when: 'The name matched neither the bundled international scale nor a PBDB lookup across its other time scales.',
      recovery:
        'Check the spelling, call paleobiology_list_intervals without a name to browse the international scale, or query by min_ma/max_ma instead.',
    },
    {
      reason: 'interval_lookup_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      retryable: true,
      when: 'The name is outside the bundled international scale and the PBDB lookup that covers the other time scales could not be reached.',
      recovery:
        'Retry in a moment; meanwhile any international-scale name still resolves offline, as does a min_ma/max_ma query.',
    },
    {
      reason: 'inverted_ma_range',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'max_ma was smaller than min_ma — the age window is inverted.',
      recovery:
        'Ages count backwards from the present: set max_ma to the older bound and min_ma to the younger one, so max_ma is at least min_ma (e.g. max_ma 100, min_ma 66).',
    },
  ],

  async handler(input, ctx) {
    if (input.max_ma != null && input.min_ma != null && input.max_ma < input.min_ma) {
      throw ctx.fail(
        'inverted_ma_range',
        `max_ma (${input.max_ma}) must be greater than or equal to min_ma (${input.min_ma}).`,
      );
    }

    const index = getIntervalIndex();
    const filters: IntervalFilters = {};
    if (input.min_ma != null) filters.minMa = input.min_ma;
    if (input.max_ma != null) filters.maxMa = input.max_ma;
    if (input.level) filters.level = input.level;

    // A rank or age exclusion never turns an offline name hit into a network lookup.
    let named = input.name ? index.filter({ name: input.name }) : undefined;
    const alias = input.name && named?.length === 0 ? intervalAlias(input.name) : undefined;
    if (alias) named = index.filter({ name: alias });
    let source: Source = 'bundled_ics';
    if (input.name && named?.length === 0) {
      // PBDB ignores empty and duplicate tokens. Only distinct names risk a partial answer.
      if (
        input.name.includes(',') &&
        new Set(
          input.name
            .toLowerCase()
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean),
        ).size !== 1
      ) {
        throw ctx.fail(
          'interval_not_found',
          'Supply one interval name at a time. Comma lists are supported only on search and diversity filters.',
          ctx.recoveryFor('interval_not_found'),
        );
      }
      const requested = alias ? `"${input.name}" or "${alias}"` : `"${input.name}"`;
      let upstream: Interval | undefined;
      try {
        upstream = alias
          ? await getPbdbService().lookupInterval(input.name, ctx, alias)
          : await getPbdbService().lookupInterval(input.name, ctx);
      } catch (err) {
        if (ctx.signal.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
        // Never let an unreachable PBDB read as "that interval does not exist" —
        // the agent gets a retry hint and keeps the offline scale.
        ctx.log.warning('Upstream interval lookup failed', {
          name: input.name,
          error: err instanceof Error ? err.message : String(err),
        });
        throw ctx.fail(
          'interval_lookup_unavailable',
          `Could not check ${requested} outside the bundled international time scale because the PBDB lookup could not be reached.`,
          { ...ctx.recoveryFor('interval_lookup_unavailable') },
        );
      }
      if (!upstream) {
        throw ctx.fail('interval_not_found', `No interval matched name ${requested}.`, {
          ...ctx.recoveryFor('interval_not_found'),
        });
      }
      named = [upstream];
      source = 'pbdb_upstream';
    }

    const matches = named ? filterIntervals(named, filters) : index.filter(filters);
    ctx.enrich.total(matches.length);
    ctx.log.info('Interval lookup', { count: matches.length, source, filters: input });

    const substitution =
      alias && named?.[0]?.name.toLowerCase() !== input.name?.toLowerCase()
        ? `Interval substitution: ${input.name} → ${alias}.`
        : undefined;
    let guidance: string | undefined;
    if (matches.length === 0) {
      if (named) {
        const found = named
          .map((iv) => `${oneLine(iv.name)} (${oneLine(iv.level)}, ${iv.max_ma}–${iv.min_ma} Ma)`)
          .join(', ');
        const constraints = [
          input.level && `level=${input.level}`,
          input.min_ma != null && `min_ma=${input.min_ma}`,
          input.max_ma != null && `max_ma=${input.max_ma}`,
        ]
          .filter(Boolean)
          .join(', ');
        guidance = `Found ${found}. No match satisfies ${constraints}. Query by name alone to see all matches.`;
      } else {
        guidance =
          'No interval matched the Ma/level filters. Widen the range or drop the level filter.';
      }
    }
    emitNotice(ctx, substitution, guidance);

    return {
      intervals: matches.map((iv) => ({ ...iv })),
      source,
      snapshot_version: index.snapshotVersion,
    };
  },

  format: (result) => {
    const lines = [
      `**Geologic intervals** (${result.snapshot_version}; source: ${result.source})`,
      '',
    ];
    for (const iv of result.intervals) {
      const parts = [
        `**${oneLine(iv.name)}** (${oneLine(iv.level)})`,
        `${iv.max_ma}–${iv.min_ma} Ma`,
      ];
      if (iv.abbrev) parts.push(`abbr ${oneLine(iv.abbrev)}`);
      parts.push(`int #${iv.interval_no}`);
      if (iv.parent_no != null) parts.push(`parent #${iv.parent_no}`);
      if (iv.scale) parts.push(`scale ${oneLine(iv.scale)}`);
      if (iv.color) parts.push(`color ${oneLine(iv.color)}`);
      lines.push(`- ${parts.join(' · ')}`);
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
