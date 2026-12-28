/**
 * @fileoverview In-memory index over the bundled PBDB international time scale.
 *
 * Backs the offline half of `paleobiology_list_intervals`: browsing the scale and
 * every name the international scale carries resolves here with no network
 * call. Names outside it — PBDB's sub-stage and regional scales — are resolved
 * upstream by the tool handler, which owns that fallback so this stays a plain
 * synchronous index. The set is small and bounded (~171 intervals) — not a
 * MirrorService or DataCanvas. Built once at startup via {@link initIntervalIndex}.
 * @module services/intervals/interval-index
 */

import type { DiversityFilter, Interval, IntervalLevel } from '../pbdb/types.js';
import { INTERNATIONAL_INTERVALS, SNAPSHOT_GENERATED } from './time-scale-data.js';

/** Normalize an interval name for case-insensitive lookup. */
const norm = (s: string): string => s.trim().toLowerCase();

const RANGE_DASH = /[\u2010-\u2015\u2212]/gu;

const prefixes = new Map([
  ['upper', 'Late'],
  ['lower', 'Early'],
  ['mid', 'Middle'],
]);

/** Return a candidate spelling only for whole prefixes followed by an interval name. */
export function intervalAlias(name: string): string | undefined {
  const end = name.search(/\s/);
  if (end < 0) return;
  const prefix = prefixes.get(name.slice(0, end).toLowerCase());
  if (!prefix) return;
  const rest = name.slice(end).trimStart();
  return rest ? `${prefix} ${rest}` : undefined;
}

/** Keep separators intact until the full expression qualifies for bundled dash normalization. */
export function resolveIntervalSelection(input: string) {
  const substitutions: string[] = [];
  const rewritten = input.replace(/[^,\u2010-\u2015\u2212-]+/gu, (part) => {
    const literal = part.trim();
    const alias = intervalAlias(literal);
    if (!alias || getIntervalIndex().byName(literal)) return part;
    substitutions.push(`${literal} → ${alias}`);
    return alias;
  });
  const interval = normalizeIntervalRange(rewritten);
  return substitutions.length
    ? { interval, intervalAliasNotice: `Interval substitutions: ${substitutions.join('; ')}.` }
    : { interval };
}

/** Regional names may contain real dashes. Rewrite only complete international spans. */
export function normalizeIntervalRange(names: string): string {
  const normalized = names.replace(RANGE_DASH, '-');
  if (normalized === names) return names;
  const index = getIntervalIndex();
  return !index.byName(names) && index.namedSpan(normalized) ? normalized : names;
}

/**
 * Oldest-first comparator (descending `max_ma`). Ties — a period and its older
 * epoch share a bottom boundary — keep snapshot order, which nests the coarser
 * interval ahead of its children.
 */
const oldestFirst = (a: Interval, b: Interval): number => b.max_ma - a.max_ma;

/** The filters `paleobiology_list_intervals` narrows the time scale by. */
export interface IntervalFilters {
  level?: IntervalLevel;
  maxMa?: number;
  minMa?: number;
  name?: string;
}

/**
 * Apply the list tool's filters to any interval set, sorted oldest-first. All
 * filters are ANDed; substring match on `name`, positive-duration Ma overlap for
 * windows (inclusive containment for explicit points), exact `level`.
 *
 * Module-level rather than a method so the same predicate and ordering apply to
 * an interval resolved upstream, which never enters the bundled index.
 */
export function filterIntervals(intervals: readonly Interval[], opts: IntervalFilters): Interval[] {
  const needle = opts.name ? norm(opts.name) : undefined;
  const isPoint = opts.minMa != null && opts.minMa === opts.maxMa;
  return intervals
    .filter((iv) => {
      if (needle && !norm(iv.name).includes(needle)) return false;
      if (opts.level && iv.level !== opts.level) return false;
      if (opts.minMa != null && (isPoint ? iv.max_ma < opts.minMa : iv.max_ma <= opts.minMa))
        return false;
      if (opts.maxMa != null && (isPoint ? iv.min_ma > opts.maxMa : iv.min_ma >= opts.maxMa))
        return false;
      return true;
    })
    .sort(oldestFirst);
}

export class IntervalIndex {
  private readonly byNameExact = new Map<string, Interval>();
  private readonly intervals: readonly Interval[];

  constructor(intervals: readonly Interval[]) {
    this.intervals = intervals;
    for (const iv of intervals) {
      this.byNameExact.set(norm(iv.name), iv);
    }
  }

  /** Identify the PBDB scale and capture date for citation. */
  get snapshotVersion(): string {
    return `PBDB international scale (scale_id=1, snapshot captured ${SNAPSHOT_GENERATED})`;
  }

  /** Exact (case-insensitive) interval lookup by name. */
  byName(name: string): Interval | undefined {
    return this.byNameExact.get(norm(name));
  }

  /** PBDB uses the outermost edges of all named intervals, even when the list has gaps. */
  namedSpan(names: string) {
    let maxMa = -Infinity;
    let minMa = Infinity;
    // Resolve each name as it ends so an unknown interval can stop a long list immediately.
    let start = 0;
    for (let end = 0; end <= names.length; end++) {
      if (end < names.length && names[end] !== ',' && names[end] !== '-') continue;
      const interval = this.byName(names.slice(start, end));
      if (!interval) return;
      maxMa = Math.max(maxMa, interval.max_ma);
      minMa = Math.min(minMa, interval.min_ma);
      start = end + 1;
    }
    return { maxMa, minMa };
  }

  /**
   * PBDB drops partial diversity bins under every time rule. Only infer cuts on the
   * bundled scale. A regional name supersedes numeric bounds just like a known name.
   */
  diversityCuts(filter: Pick<DiversityFilter, 'interval' | 'maxMa' | 'minMa' | 'resolution'>) {
    const span = filter.interval
      ? this.namedSpan(filter.interval.replace(RANGE_DASH, '-'))
      : filter;
    if (!span) return;
    const { maxMa, minMa } = span;
    if (maxMa === undefined && minMa === undefined) return;

    const cuts = this.intervals
      .filter(
        (iv) =>
          iv.level === filter.resolution &&
          ((maxMa !== undefined && iv.min_ma < maxMa && maxMa < iv.max_ma) ||
            (minMa !== undefined && iv.min_ma < minMa && minMa < iv.max_ma)),
      )
      .sort(oldestFirst);
    const oldest = cuts[0];
    const youngest = cuts.at(-1);
    if (!oldest || !youngest) return;

    const coversBin = (level: IntervalLevel) =>
      this.intervals.some(
        (iv) =>
          iv.level === level &&
          (maxMa === undefined || maxMa >= iv.max_ma) &&
          (minMa === undefined || minMa <= iv.min_ma),
      );
    let finer: 'epoch' | 'age' | undefined;
    if (!coversBin(filter.resolution)) {
      if (filter.resolution === 'period' && coversBin('epoch')) finer = 'epoch';
      else if (filter.resolution !== 'age' && coversBin('age')) finer = 'age';
    }
    return {
      cuts,
      maxMa: maxMa === undefined ? undefined : Math.max(maxMa, oldest.max_ma),
      minMa: minMa === undefined ? undefined : Math.min(minMa, youngest.min_ma),
      finer,
    };
  }

  /**
   * Filter the bundled intervals for the list tool. Sorted oldest-first, same as
   * {@link all} — the bundled snapshot is in hierarchical eon→age traversal order
   * (roughly youngest-first), so returning raw array order here would contradict
   * the schema's oldest-first contract.
   */
  filter(opts: IntervalFilters): Interval[] {
    return filterIntervals(this.intervals, opts);
  }

  /** All intervals, optionally restricted to one level. Sorted oldest-first. */
  all(level?: IntervalLevel): Interval[] {
    return this.filter(level ? { level } : {});
  }
}

let _index: IntervalIndex | undefined;

/** Build the singleton index from the bundled snapshot. Call in setup(). */
export function initIntervalIndex(): void {
  _index = new IntervalIndex(INTERNATIONAL_INTERVALS);
}

/** Resolve the index; throws if not initialized. */
export function getIntervalIndex(): IntervalIndex {
  if (!_index) {
    throw new Error('IntervalIndex not initialized — call initIntervalIndex() in setup()');
  }
  return _index;
}
