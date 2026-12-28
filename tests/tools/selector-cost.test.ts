/**
 * @fileoverview Bound selector parsing CPU independently of transport or server load.
 * @module tests/tools/selector-cost
 */
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { beforeAll, expect, it } from 'vitest';
import { CountryFilterSchema, resolveCountry } from '@/mcp-server/tools/country-filter.js';
import { ignoredFilterNotice, taxonPatternNotice } from '@/mcp-server/tools/pbdb-notices.js';
import {
  initIntervalIndex,
  resolveIntervalSelection,
} from '@/services/intervals/interval-index.js';

beforeAll(initIntervalIndex);
const ctx = createMockContext();
const scans = [
  ['taxon prefix', (n: number) => () => taxonPatternNotice(`${'a'.repeat(n)}\ny`, 'search')],
  ['taxon separators', (n: number) => () => taxonPatternNotice('^ \r\n'.repeat(n / 4), 'search')],
  ['qualified names', (n: number) => () => taxonPatternNotice('A:'.repeat(n / 2), 'lookup')],
  ['interval prefix', (n: number) => () => resolveIntervalSelection(`Upper ${' '.repeat(n)}\ny`)],
  [
    'interval list',
    (n: number) => () => resolveIntervalSelection('Mid X,'.repeat(Math.floor(n / 6))),
  ],
  ['interval breaks', (n: number) => () => resolveIntervalSelection('  \r\n'.repeat(n / 4))],
  [
    'country aliases',
    (n: number) => () =>
      resolveCountry(CountryFilterSchema.parse(`${'GB,'.repeat(Math.floor(n / 3))}UK`), ctx),
  ],
  [
    'ocean codes',
    (n: number) => () => CountryFilterSchema.safeParse(`${'O7,'.repeat(Math.floor(n / 3))}O8`),
  ],
  [
    'place warnings',
    (n: number) => () => ignoredFilterNotice([`Field 'state': the value '${'a'.repeat(n)}\ny`]),
  ],
] as const;

function measure(scan: () => unknown, repeats: number) {
  const start = process.threadCpuUsage();
  for (let i = 0; i < repeats; i++) scan();
  const { user, system } = process.threadCpuUsage(start);
  return (user + system) / repeats;
}

it.each(scans)('%s stays linear over a 64-fold span', { timeout: 0 }, (_, make) => {
  const small = make(5000);
  for (let n = 10000; n <= 320000; n *= 2) {
    const scan = make(n);
    let growth = Infinity;
    for (let trial = 0; trial < 3; trial++) {
      const baseline = measure(small, 5);
      const current = measure(scan, 1);
      expect(current).toBeLessThan(500000);
      growth = Math.min(growth, current / Math.max(1, baseline));
    }
    expect(growth).toBeLessThan(256);
  }
});
