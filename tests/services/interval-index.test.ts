/**
 * @fileoverview Tests for the bundled-snapshot IntervalIndex — name lookup, Ma
 * overlap, level filtering, and the snapshot version string.
 * @module tests/services/interval-index
 */

import { describe, expect, it } from 'vitest';
import { IntervalIndex } from '@/services/intervals/interval-index.js';
import { INTERNATIONAL_INTERVALS } from '@/services/intervals/time-scale-data.js';

const index = new IntervalIndex(INTERNATIONAL_INTERVALS);

describe('IntervalIndex', () => {
  it('bundles the PBDB international scale with every level present', () => {
    const levels = new Set(index.all().map((iv) => iv.level));
    expect(levels).toEqual(new Set(['eon', 'era', 'period', 'epoch', 'age']));
    expect(index.all().length).toBeGreaterThan(150);
  });

  it.each([
    ['Anisian', 247, 241.464],
    ['Middle Triassic', 247, 237],
    ['Early Triassic', 251.902, 247],
    ['Induan', 251.902, 250.8],
    ['Olenekian', 250.8, 247],
    ['Lopingian', 259.857, 251.902],
    ['Wuchiapingian', 259.857, 254.14],
    ['Guadalupian', 274.4, 259.857],
    ['Capitanian', 264.28, 259.857],
  ])('pins the captured PBDB boundaries of %s', (name, max, min) => {
    expect(index.byName(name)).toMatchObject({ max_ma: max, min_ma: min });
  });

  it('resolves a named interval case-insensitively to its Ma boundaries', () => {
    const m = index.byName('maastrichtian');
    expect(m).toBeDefined();
    expect(m?.name).toBe('Maastrichtian');
    expect(m?.level).toBe('age');
    expect(m?.max_ma).toBe(72.2);
    expect(m?.min_ma).toBe(66);
  });

  it.each([
    [{ maxMa: 387.7 }, 'Givetian', 387.95, undefined],
    [{ minMa: 358.9 }, 'Famennian', undefined, 358.86],
    [{ maxMa: 387.7, minMa: 387 }, 'Givetian', 387.95, 382.31],
    [{ maxMa: 387.7, minMa: 0 }, 'Givetian', 387.95, 0],
  ] as const)('expands only the cut age edges for %j', (bounds, name, maxMa, minMa) => {
    expect(index.diversityCuts({ resolution: 'age', ...bounds })).toMatchObject({
      cuts: [{ name }],
      maxMa,
      minMa,
      finer: undefined,
    });
  });

  it.each([
    [' Late Devonian ', 'epoch'],
    ['Frasnian', 'age'],
    ['givetian - Famennian, Frasnian', 'epoch'],
  ])('finds the coarsest complete subdivision of %s', (interval, finer) => {
    expect(index.diversityCuts({ resolution: 'period', interval })?.finer).toBe(finer);
  });

  it('applies the same cuts to copied ranges without inferring unknown spans', () => {
    expect(
      index.diversityCuts({ resolution: 'epoch', interval: 'Givetian – Famennian' }),
    ).toMatchObject({
      cuts: [{ name: 'Middle Devonian' }],
    });
    expect(
      index.diversityCuts({ resolution: 'epoch', interval: 'Givetian – Lancian' }),
    ).toBeUndefined();
  });

  it('does not recommend a finer resolution when a full bin already fits or none can fit', () => {
    expect(
      index.diversityCuts({ resolution: 'epoch', interval: 'Givetian-Famennian' })?.finer,
    ).toBeUndefined();
    expect(
      index.diversityCuts({ resolution: 'period', maxMa: 380, minMa: 379 })?.finer,
    ).toBeUndefined();
  });

  it('filters by name substring, oldest-first', () => {
    const hits = index.filter({ name: 'cretaceous' });
    // The Early Cretaceous shares the period's 143.1 Ma bottom boundary, so the
    // containing period leads; the Late Cretaceous (100.5 Ma) comes last.
    expect(hits.map((iv) => iv.name)).toEqual([
      'Cretaceous',
      'Early Cretaceous',
      'Late Cretaceous',
    ]);
  });

  it('filters by Ma overlap', () => {
    // 70 Ma falls inside the Maastrichtian (66–72.2) and Late Cretaceous (66–100.5).
    const hits = index.filter({ minMa: 70, maxMa: 70, level: 'age' });
    expect(hits.map((iv) => iv.name)).toContain('Maastrichtian');
  });

  it('includes both neighboring ages at an explicit boundary point', () => {
    expect(index.filter({ minMa: 66, maxMa: 66, level: 'age' }).map((iv) => iv.name)).toEqual([
      'Maastrichtian',
      'Danian',
    ]);
    expect(index.filter({ minMa: 0, maxMa: 0, level: 'age' }).map((iv) => iv.name)).toEqual([
      'Meghalayan',
    ]);
  });

  it.each([
    [
      { minMa: 66, maxMa: 100.5 },
      ['Cenomanian', 'Turonian', 'Coniacian', 'Santonian', 'Campanian', 'Maastrichtian'],
    ],
    [{ minMa: 70, maxMa: 71 }, ['Maastrichtian']],
    [
      { minMa: 66 },
      ['Albian', 'Cenomanian', 'Turonian', 'Coniacian', 'Santonian', 'Campanian', 'Maastrichtian'],
    ],
    [
      { maxMa: 100.5 },
      ['Cenomanian', 'Turonian', 'Coniacian', 'Santonian', 'Campanian', 'Maastrichtian', 'Danian'],
    ],
  ])('requires positive-duration overlap for window %j', (window, expected) => {
    const neighbors = index.all('age').filter((iv) => iv.max_ma <= 113.2 && iv.min_ma >= 61.66);
    const subset = new IntervalIndex(neighbors);
    expect(subset.filter({ ...window, level: 'age' }).map((iv) => iv.name)).toEqual(expected);
  });

  it('returns FILTERED intervals oldest-first, not raw snapshot order', () => {
    // The snapshot is a hierarchical eon→age traversal that runs roughly
    // youngest-first; the schema, format(), and all() all promise oldest-first,
    // so filter() must sort too rather than leak the traversal order.
    const periods = index.filter({ level: 'period' });
    expect(periods.length).toBeGreaterThan(10);
    expect(periods[0]?.name).toBe('Siderian');
    expect(periods.at(-1)?.name).toBe('Quaternary');
    for (let i = 1; i < periods.length; i++) {
      expect(periods[i - 1]!.max_ma).toBeGreaterThanOrEqual(periods[i]!.max_ma);
    }
  });

  it('restricts to a single level', () => {
    const periods = index.all('period');
    expect(periods.every((iv) => iv.level === 'period')).toBe(true);
    expect(periods.map((iv) => iv.name)).toContain('Cretaceous');
    expect(periods.map((iv) => iv.name)).not.toContain('Maastrichtian');
  });

  it('returns intervals oldest-first', () => {
    const all = index.all();
    for (let i = 1; i < all.length; i++) {
      expect(all[i - 1]!.max_ma).toBeGreaterThanOrEqual(all[i]!.max_ma);
    }
  });

  it('exposes a citable snapshot version', () => {
    expect(index.snapshotVersion).toMatch(
      /^PBDB international scale \(scale_id=1, snapshot captured \d{4}-\d{2}-\d{2}\)$/,
    );
  });
});
