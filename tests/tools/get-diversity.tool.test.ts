/**
 * @fileoverview Handler tests for paleobiology_get_diversity. Covers the happy
 * path (full bin set inline), the oldest-first reordering of PBDB's native
 * newest-first bins (structuredContent + content[]), the required-field-on-empty
 * regression (a zero-bin result must still return { bins: [] } that validates and
 * carries an actionable notice), the warning disclosure that separates an
 * unresolvable base_name from a clade with no data in the span, the filter →
 * service mapping, blank form-client inputs read as unset, the inverted-Ma
 * boundary guard (rejected before any PBDB call), the declared recovery for a
 * filter PBDB rejected, and format() parity for both populated and empty results,
 * with upstream line breaks flattened in content[].
 *
 * The PBDB layer is never hit: getPbdbService().getDiversity is a per-test fake.
 * @module tests/tools/get-diversity.tool
 */

import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initIntervalIndex } from '@/services/intervals/interval-index.js';
import { normalizeDiversityBin } from '@/services/pbdb/pbdb-service.js';
import type { DiversityBin, DiversityFilter } from '@/services/pbdb/types.js';
import { expectMcpError } from '../helpers/expect-error.js';

const getDiversity = vi.fn();

vi.mock('@/services/pbdb/pbdb-service.js', async (importActual) => {
  const actual = await importActual<typeof import('@/services/pbdb/pbdb-service.js')>();
  return { ...actual, getPbdbService: () => ({ getDiversity }) };
});

const { getDiversityTool } = await import('@/mcp-server/tools/definitions/get-diversity.tool.js');

const cretaceousBin: DiversityBin = {
  interval: 'Cretaceous',
  max_ma: 143.1,
  min_ma: 66,
  sampled_in_bin: 1328,
  implied: 44,
  originations: 1276,
  extinctions: 1328,
  range_through: 0,
  n_occurrences: 16198,
};

const jurassicBin: DiversityBin = {
  interval: 'Jurassic',
  max_ma: 201.4,
  min_ma: 143.1,
  sampled_in_bin: 220,
  implied: 30,
  originations: 180,
  extinctions: 160,
  range_through: 40,
  n_occurrences: 1200,
};

const triassicBin: DiversityBin = {
  interval: 'Triassic',
  max_ma: 251.902,
  min_ma: 201.4,
  sampled_in_bin: 60,
  implied: 5,
  originations: 55,
  extinctions: 40,
  range_through: 10,
  n_occurrences: 300,
};

describe('paleobiology_get_diversity', () => {
  beforeAll(initIntervalIndex);

  beforeEach(() => {
    getDiversity.mockReset();
  });

  it('names preservation and identification quality alongside the binning rule', async () => {
    getDiversity.mockResolvedValue({ bins: [cretaceousBin] });
    const result = await runToolContract(getDiversityTool, {
      base_name: 'Dinosauria',
      preservation: ['regular', 'ichno'],
      id_quality: 'genus_certain',
      timerule: 'overlap',
    });
    for (const part of [
      'timerule=overlap',
      'preservation=regular,ichno',
      'id_quality=genus_certain',
    ]) {
      expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(part) });
      expect(renderText(result.content)).toContain(part);
    }
  });

  it('characterizes sampled turnover without changing the counts', async () => {
    getDiversity.mockResolvedValue({ bins: [cretaceousBin] });
    const ctx = createMockContext({ errors: getDiversityTool.errors });
    const result = await getDiversityTool.handler(
      getDiversityTool.input.parse({ base_name: 'Dinosauria' }),
      ctx,
    );
    expect(result.bins[0]).toMatchObject({ originations: 1276, extinctions: 1328 });
  });

  it('keeps PBDB coverage and turnover edges even when the time window spans more bins', async () => {
    getDiversity.mockResolvedValue({
      bins: [jurassicBin],
      summary: { n_occs: 1250, bin_total: 1200, imprecise_time: 50 },
    });
    const result = await runToolContract(getDiversityTool, {
      base_name: 'Dinosauria',
      max_ma: 240,
      min_ma: 70,
    });
    expect(result.structuredContent).toMatchObject({
      bins: [jurassicBin],
      summary: { n_occs: 1250, bin_total: 1200, imprecise_time: 50 },
      notice: expect.stringContaining('oldest returned bin (Jurassic)'),
    });
    expect(renderText(result.content)).toContain('**imprecise_time:** 50');
    expect(renderText(result.content)).toContain('youngest returned bin (Jurassic)');
  });

  it.each(['major', 'contain', 'overlap'])(
    'names both cut ages without attributing every exclusion to them (%s)',
    async (timerule) => {
      const frasnian = {
        interval: 'Frasnian',
        max_ma: 382.31,
        min_ma: 372.15,
        sampled_in_bin: 225,
        implied: 2,
        originations: 225,
        extinctions: 225,
        range_through: 0,
        n_occurrences: 4547,
      };
      getDiversity.mockResolvedValue({
        bins: [frasnian],
        warnings: ['locality was not recognized'],
      });
      const result = await runToolContract(getDiversityTool, {
        base_name: 'Brachiopoda',
        max_ma: 387.7,
        min_ma: 358.9,
        resolution: 'age',
        timerule,
      });
      expect(result.structuredContent).toMatchObject({ bins: [frasnian], totalCount: 1 });
      expect(result.structuredContent).not.toHaveProperty('summary');
      for (const surface of [
        (result.structuredContent as { notice: string }).notice,
        renderText(result.content),
      ]) {
        expect(surface).toContain('Givetian (387.95–382.31 Ma)');
        expect(surface).toContain('Famennian (372.15–358.86 Ma)');
        expect(surface).toContain('max_ma=387.95');
        expect(surface).toContain('min_ma=358.86');
        expect(surface).toContain('imprecise_time');
        expect(surface).toContain('locality was not recognized');
        expect(surface).toContain('oldest returned bin (Frasnian)');
        expect(surface).toContain(`timerule=${timerule}`);
      }
    },
  );

  it('reports one cut for two edges inside the Devonian and offers an age curve', async () => {
    getDiversity.mockResolvedValue({ bins: [] });
    const result = await runToolContract(getDiversityTool, {
      base_name: 'Brachiopoda',
      interval: 'Frasnian',
      resolution: 'period',
    });
    for (const surface of [
      (result.structuredContent as { notice: string }).notice,
      renderText(result.content),
    ]) {
      expect(surface.match(/Devonian \(419\.62–358\.86 Ma\)/g)).toHaveLength(1);
      expect(surface).toContain('resolution: "age"');
      expect(surface).toContain('replace interval');
      expect(surface).toContain('max_ma=419.62');
      expect(surface).toContain('min_ma=358.86');
      expect(surface).toContain('recent=false');
    }
  });

  it.each(['Givetian-Famennian', 'Famennian, Givetian'])(
    'expands the continuous named span %s without using superseded ages',
    async (interval) => {
      getDiversity.mockResolvedValue({ bins: [] });
      const result = await runToolContract(getDiversityTool, {
        base_name: 'Brachiopoda',
        interval,
        max_ma: 10,
        min_ma: 5,
        resolution: 'epoch',
      });
      for (const surface of [
        (result.structuredContent as { notice: string }).notice,
        renderText(result.content),
      ]) {
        expect(surface).toContain('Middle Devonian (393.47–382.31 Ma)');
        expect(surface).toContain('max_ma=393.47');
        expect(surface).toContain('min_ma=358.86');
        expect(surface).toContain('interval takes precedence');
        expect(surface).not.toMatch(/Late Devonian|Miocene|Pliocene/);
      }
    },
  );

  it.each([
    { max_ma: 387.95, min_ma: 358.86 },
    { interval: 'Rancholabrean', max_ma: 387.7 },
    { interval: 'Frasnian,Rancholabrean' },
    { interval: 'Unresolved' },
    {},
  ])('avoids cut inference for aligned, unresolved and absent windows (%j)', async (window) => {
    getDiversity.mockResolvedValue({ bins: [] });
    const result = await runToolContract(getDiversityTool, {
      base_name: 'Brachiopoda',
      resolution: 'age',
      ...window,
    });
    expect(result.isError).toBeFalsy();
    for (const surface of [
      (result.structuredContent as { notice: string }).notice,
      renderText(result.content),
    ]) {
      expect(surface).not.toMatch(/partial bins|Givetian|Famennian|imprecise_time/);
    }
  });

  it('passes lithology unchanged and keeps ignored-filter guidance on both surfaces', async () => {
    getDiversity.mockResolvedValue({ bins: [], warnings: ['unknown lithology type'] });
    const result = await runToolContract(getDiversityTool, {
      base_id: 38613,
      lithology: 'carbonate,^bafflestone',
    });
    expect(result.structuredContent).toMatchObject({
      bins: [],
      notice: expect.stringContaining('lithology=carbonate,^bafflestone'),
    });
    expect(renderText(result.content)).toContain('unknown lithology type');
    expect(renderText(result.content)).toContain('lithology=carbonate,^bafflestone');
    expect(getDiversity).toHaveBeenCalledWith(
      expect.objectContaining({ lithology: 'carbonate,^bafflestone' }),
      expect.anything(),
    );
  });

  it('preserves boundary components and distinguishes zero from unknown on both surfaces', async () => {
    getDiversity.mockResolvedValue({
      bins: [
        normalizeDiversityBin({
          interval_name: 'Campanian',
          max_ma: 83.6,
          min_ma: 72.2,
          X_Ft: 71,
          X_bL: 32,
          X_FL: 246,
          X_bt: 41,
          sampled_in_bin: 378,
          implied_in_bin: 31,
          n_occs: 4804,
        }),
        normalizeDiversityBin({ interval_name: 'Santonian', max_ma: 85.7, min_ma: 83.6, X_FL: 0 }),
      ],
    });
    const result = await runToolContract(getDiversityTool, {
      base_name: 'Dinosauria',
      resolution: 'age',
    });
    expect(result.structuredContent).toMatchObject({
      bins: [
        { singletons: 0 },
        {
          singletons: 246,
          first_through: 71,
          bottom_last: 32,
          originations: 317,
          extinctions: 278,
          range_through: 41,
        },
      ],
    });
    expect(result.structuredContent).not.toHaveProperty('bins.0.first_through');
    expect(result.structuredContent).not.toHaveProperty('bins.0.bottom_last');
    const text = renderText(result.content);
    expect(text).toContain('| singletons | first_through | bottom_last |');
    expect(text).toContain(
      '| Campanian | 83.6–72.2 | 378 | 31 | 317 | 278 | 41 | 4804 | 246 | 71 | 32 |',
    );
    expect(text).toContain(
      '| Santonian | 85.7–83.6 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | unknown | unknown |',
    );
  });

  it('keeps PBDB’s Barremian implied count separate from sampled and range-through counts', async () => {
    getDiversity.mockResolvedValue({
      bins: [
        {
          interval: 'Barremian',
          max_ma: 125.77,
          min_ma: 121.4,
          sampled_in_bin: 0,
          implied: 1,
          originations: 0,
          extinctions: 0,
          range_through: 0,
          n_occurrences: 1,
        },
      ],
    });
    const result = await runToolContract(getDiversityTool, {
      base_name: 'Tyrannosauridae',
      interval: 'Cretaceous',
      resolution: 'age',
    });
    expect(result.structuredContent).toMatchObject({
      bins: [{ sampled_in_bin: 0, implied: 1, range_through: 0 }],
    });
    expect(renderText(result.content)).toContain(
      '| Barremian | 125.77–121.4 | 0 | 1 | 0 | 0 | 0 | 1 |',
    );
  });

  it('explains the implied count separately from range-through in the schema and notices', async () => {
    getDiversity.mockResolvedValue({ bins: [cretaceousBin] });
    const result = await runToolContract(getDiversityTool, { base_id: 38613 });
    const schema = getDiversityTool.output.shape.bins.element.shape;
    expect(schema.implied.description).toContain('imprecisely identified occurrences');
    expect(schema.range_through.description).toContain('crosses both boundaries');
    expect(result.structuredContent).toMatchObject({
      notice: expect.stringContaining('imprecisely identified occurrences'),
    });
    expect(renderText(result.content)).toContain('imprecisely identified occurrences');
    expect(renderText(result.content)).toContain('crosses both boundaries');
  });

  it.each([
    {
      input: { interval: 'Maastrichtian', max_ma: 10, min_ma: 5 },
      mentioned: 'max_ma=10 and min_ma=5',
      bins: [cretaceousBin],
    },
    { input: { interval: 'Maastrichtian', min_ma: 0 }, mentioned: 'min_ma=0', bins: [] },
    { input: { interval: 'Maastrichtian', max_ma: 10 }, mentioned: 'max_ma=10', bins: [] },
  ])(
    'discloses ignored bounds with interval and other guidance ($mentioned)',
    async ({ input, mentioned, bins }) => {
      getDiversity.mockResolvedValue({ bins, warnings: ['some locality was not recognized'] });
      const result = await runToolContract(getDiversityTool, { base_id: 38613, ...input });
      expect(result.structuredContent).toMatchObject({ bins });
      for (const surface of [
        (result.structuredContent as { notice: string }).notice,
        renderText(result.content),
      ]) {
        expect(surface).toContain(`interval takes precedence over ${mentioned}.`);
        expect(surface).toContain('some locality was not recognized');
        if (bins.length === 0) {
          expect(surface).toContain('Applied selectors:');
          expect(surface.split('Applied selectors:')[1]).not.toMatch(/m(?:ax|in)_ma=/);
        }
      }
    },
  );

  it.each([
    { interval: 'Maastrichtian' },
    { max_ma: 10, min_ma: 5 },
    { interval: ' ', max_ma: 10 },
  ])('does not report precedence for a single time selector (%o)', async (input) => {
    getDiversity.mockResolvedValue({ bins: [] });
    const result = await runToolContract(getDiversityTool, { base_id: 38613, ...input });
    expect(result.isError).toBeFalsy();
    expect((result.structuredContent as { notice: string }).notice).not.toContain(
      'takes precedence',
    );
    expect(renderText(result.content)).not.toContain('takes precedence');
  });

  it.each([false, true])(
    'discloses sampled turnover and recent=%s on both surfaces',
    async (recent) => {
      getDiversity.mockResolvedValue({ bins: [cretaceousBin, triassicBin] });
      const result = await runToolContract(getDiversityTool, { base_name: 'Dinosauria', recent });
      expect(result.isError).toBeFalsy();
      const text = renderText(result.content);
      const notice = String((result.structuredContent as { notice: string }).notice);
      for (const value of [
        'selected occurrence set',
        'Triassic',
        'Cretaceous',
        `recent=${recent}`,
        'not established biological events',
      ]) {
        expect(notice).toContain(value);
        expect(text).toContain(value);
      }
      if (recent)
        expect(getDiversity).toHaveBeenCalledWith(
          expect.objectContaining({ recent: true }),
          expect.anything(),
        );
      else expect(getDiversity.mock.calls[0]![0]).not.toHaveProperty('recent');
    },
  );

  it('forwards normalized geographic and environmental filters without changing formation names', async () => {
    getDiversity.mockResolvedValue({ bins: [] });
    const ctx = createMockContext({ errors: getDiversityTool.errors });
    await getDiversityTool.handler(
      getDiversityTool.input.parse({
        base_name: 'Bivalvia',
        country: ' noa , ^us ',
        formation: 'Some Group Formation',
        environment: 'freshwater',
        lngmin: 170,
        lngmax: -170,
        latmin: 60,
        min_ma: 66,
      }),
      ctx,
    );
    expect(getDiversity).toHaveBeenCalledWith(
      expect.objectContaining({
        country: 'NOA,^US',
        formation: 'Some Group Formation',
        environment: 'freshwater',
        lngmin: 170,
        lngmax: -170,
        latmin: 60,
        minMa: 66,
      }),
      expect.anything(),
    );
    const notice = String(getEnrichment(ctx).notice);
    for (const value of [
      'NOA,^US',
      'Some Group Formation',
      'freshwater',
      'lngmin=170',
      'lngmax=-170',
      'latmin=60',
      'min_ma=66',
    ])
      expect(notice).toContain(value);
    expect(notice).not.toContain('all time');
    expect(notice).not.toContain('max_ma=');
    expect(notice).toContain('recent=false');
  });

  it('rejects a lone longitude edge with recovery before service I/O on both surfaces', async () => {
    const result = await runToolContract(getDiversityTool, { base_name: 'Bivalvia', lngmin: 10 });
    expect(result.structuredContent).toMatchObject({
      error: {
        data: { reason: 'incomplete_bbox', recovery: { hint: expect.stringContaining('lngmax') } },
      },
    });
    expect(renderText(result.content)).toContain('lngmax');
    expect(getDiversity).not.toHaveBeenCalled();
  });

  it('rejects malformed country syntax before service I/O on both surfaces', async () => {
    const result = await runToolContract(getDiversityTool, {
      base_name: 'Bivalvia',
      country: 'USA',
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_arguments' } },
    });
    expect(renderText(result.content)).toContain('country');
    expect(getDiversity).not.toHaveBeenCalled();
  });

  it('accepts lone and inverted latitude bounds and blank optional filters', async () => {
    getDiversity.mockResolvedValue({ bins: [] });
    for (const bounds of [{ latmax: -60 }, { latmin: 80, latmax: 10 }]) {
      const result = await runToolContract(getDiversityTool, {
        base_name: 'Bivalvia',
        country: '',
        formation: '  ',
        environment: '' as never,
        ...bounds,
      });
      expect(result.isError).toBeFalsy();
      expect(getDiversity).toHaveBeenLastCalledWith(
        expect.objectContaining(bounds),
        expect.anything(),
      );
      expect((result.structuredContent as { notice: string }).notice).toContain('recent=false');
    }
  });

  it.each([{ bins: [] }, { bins: [cretaceousBin] }])(
    'discloses recent policy for empty and one-bin curves on both surfaces',
    async ({ bins }) => {
      getDiversity.mockResolvedValue({ bins });
      const result = await runToolContract(getDiversityTool, {
        base_name: 'Bivalvia',
        recent: true,
      });
      expect(result.isError).toBeFalsy();
      const notice = String((result.structuredContent as { notice: string }).notice);
      expect(notice).toContain('recent=true');
      expect(renderText(result.content)).toContain('recent=true');
      if (bins.length)
        expect(notice).toContain(
          'oldest returned bin (Cretaceous) originations and youngest returned bin (Cretaceous) extinctions',
        );
      else expect(notice).toContain('Selection boundaries can truncate ranges');
    },
  );

  it('returns the full bin set inline and conforms to the output schema', async () => {
    getDiversity.mockResolvedValue({ bins: [cretaceousBin] });
    const ctx = createMockContext({ errors: getDiversityTool.errors });
    const input = getDiversityTool.input.parse({ base_name: 'Dinosauria' });
    const result = await getDiversityTool.handler(input, ctx);

    expect(result).toEqual(expect.schemaMatching(getDiversityTool.output));
    expect(result.bins).toHaveLength(1);
    expect(result.bins[0]).toMatchObject({ interval: 'Cretaceous', originations: 1276 });
    expect(getEnrichment(ctx)).toMatchObject({ totalCount: 1 });
  });

  it('reorders PBDB newest-first bins to oldest-first (Triassic → Jurassic → Cretaceous)', async () => {
    // PBDB returns the Mesozoic newest-first; the handler flips it to oldest-first
    // so structuredContent.bins matches the schema's documented order.
    getDiversity.mockResolvedValue({ bins: [cretaceousBin, jurassicBin, triassicBin] });
    const ctx = createMockContext({ errors: getDiversityTool.errors });
    const input = getDiversityTool.input.parse({ base_name: 'Dinosauria', interval: 'Mesozoic' });
    const result = await getDiversityTool.handler(input, ctx);

    expect(result).toEqual(expect.schemaMatching(getDiversityTool.output));
    expect(result.bins.map((b) => b.interval)).toEqual(['Triassic', 'Jurassic', 'Cretaceous']);
    // max_ma strictly descending — oldest interval (highest max_ma) first.
    expect(result.bins.map((b) => b.max_ma)).toEqual([251.902, 201.4, 143.1]);
    // format() renders the same oldest-first order in content[].
    const text = renderText(getDiversityTool.format?.(result));
    expect(text.indexOf('Triassic')).toBeLessThan(text.indexOf('Jurassic'));
    expect(text.indexOf('Jurassic')).toBeLessThan(text.indexOf('Cretaceous'));
  });

  it('applies count/resolution defaults and forwards span filters to the service', async () => {
    let captured: DiversityFilter | undefined;
    getDiversity.mockImplementation(async (filter: DiversityFilter) => {
      captured = filter;
      return { bins: [] };
    });
    const ctx = createMockContext({ errors: getDiversityTool.errors });
    const input = getDiversityTool.input.parse({
      base_name: 'Ammonoidea',
      max_ma: 251.9,
      min_ma: 66,
    });
    await getDiversityTool.handler(input, ctx);
    expect(captured).toEqual({
      baseName: 'Ammonoidea',
      count: 'genera', // default
      resolution: 'period', // default
      maxMa: 251.9,
      minMa: 66,
    });
  });

  it('accepts base_id as the sole clade selector and maps it to the service (#20)', async () => {
    let captured: DiversityFilter | undefined;
    getDiversity.mockImplementation(async (filter: DiversityFilter) => {
      captured = filter;
      return { bins: [cretaceousBin] };
    });
    const ctx = createMockContext({ errors: getDiversityTool.errors });
    const input = getDiversityTool.input.parse({ base_id: 52775, resolution: 'period' });
    const out = await getDiversityTool.handler(input, ctx);

    expect(captured).toEqual({ baseId: 52775, count: 'genera', resolution: 'period' });
    expect(captured).not.toHaveProperty('baseName');
    expect(out.bins).toHaveLength(1);
    expect(getEnrichment(ctx).totalCount).toBe(1);
  });

  it('rejects a call with neither base_name nor base_id (#20, missing_filter)', async () => {
    // base_name used to be a required input, which made base_id unreachable —
    // loosening it means this tool needs a missing-filter guard it never had.
    const ctx = createMockContext({ errors: getDiversityTool.errors });
    const input = getDiversityTool.input.parse({ resolution: 'epoch' });
    const err = await expectMcpError(() => getDiversityTool.handler(input, ctx));
    expect(err.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(err.data?.reason).toBe('missing_filter');
    expect(err.message).toBe(
      'paleobiology_get_diversity needs a clade to count — supply base_name or base_id.',
    );
    expect(getDiversity).not.toHaveBeenCalled();
  });

  describe('blank optional inputs (#22)', () => {
    it('reads a blank base_name as unset: missing_filter, no PBDB request', async () => {
      const result = await runToolContract(getDiversityTool, { base_name: '' });

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.InvalidParams,
          data: {
            reason: 'missing_filter',
            recovery: {
              hint: 'Provide a clade-inclusive base_name (e.g. "Dinosauria"), or a base_id resolved with paleobiology_get_taxon, then retry.',
            },
          },
        },
      });
      expect(getDiversity).not.toHaveBeenCalled();
    });

    it('counts genera by period from base_id alone when every other field is blank', async () => {
      getDiversity.mockResolvedValue({ bins: [cretaceousBin] });
      const result = await runToolContract(getDiversityTool, {
        base_name: '',
        base_id: 38613,
        count: '' as never,
        resolution: '' as never,
        interval: '  ',
      });

      expect(result.isError).toBeFalsy();
      expect(getDiversity).toHaveBeenCalledWith(
        { baseId: 38613, count: 'genera', resolution: 'period' },
        expect.anything(),
      );
    });

    it('still rejects an unknown count as invalid arguments', async () => {
      const result = await runToolContract(getDiversityTool, {
        base_name: 'Dinosauria',
        count: 'bogus' as never,
      });

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.InvalidParams,
          message: expect.stringContaining('count: Invalid option'),
        },
      });
      expect(getDiversity).not.toHaveBeenCalled();
    });
  });

  it('declares a recovery for a filter value PBDB rejected (#24)', async () => {
    getDiversity.mockRejectedValue(
      new McpError(
        JsonRpcErrorCode.InvalidParams,
        "PBDB rejected the getDiversity query: Unknown interval 'Foobarian'; No valid interval names were given.",
        { operation: 'getDiversity', reason: 'pbdb_invalid_parameter' },
      ),
    );
    const result = await runToolContract(getDiversityTool, {
      base_name: 'Dinosauria',
      interval: 'Foobarian',
    });

    expect(result.isError).toBe(true);
    const error = (result.structuredContent as { error: { message: string; data: unknown } }).error;
    expect(error.message).toBe(
      "PBDB rejected the getDiversity query: Unknown interval 'Foobarian'; No valid interval names were given.",
    );
    expect(error.data).toMatchObject({
      reason: 'pbdb_invalid_parameter',
      recovery: {
        hint: 'Correct the value PBDB named in the message — confirm an interval name with paleobiology_list_intervals or a taxon name with paleobiology_get_taxon — or replace that filter with another one (a max_ma/min_ma range for an interval, base_id for a taxon), then retry.',
      },
    });
  });

  it('rejects base_name + base_id together at the boundary (#20)', async () => {
    const ctx = createMockContext({ errors: getDiversityTool.errors });
    const input = getDiversityTool.input.parse({ base_name: 'Ammonoidea', base_id: 52775 });
    const err = await expectMcpError(() => getDiversityTool.handler(input, ctx));
    expect(err.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(err.data?.reason).toBe('conflicting_taxon_filter');
    expect(err.message).toBe(
      'Got base_name "Ammonoidea" and base_id 52775 — PBDB accepts only one clade selector.',
    );
    expect(JSON.stringify(err.data)).toMatch(/Send base_id alone/);
    expect(getDiversity).not.toHaveBeenCalled();
  });

  it('names the taxon id in the empty-bins notice when the filter was base_id (#20)', async () => {
    getDiversity.mockResolvedValue({ bins: [] });
    const ctx = createMockContext({ errors: getDiversityTool.errors });
    await getDiversityTool.handler(
      getDiversityTool.input.parse({ base_id: 52775, interval: 'Holocene' }),
      ctx,
    );
    expect(String(getEnrichment(ctx).notice)).toContain(
      'No diversity bins for "taxon_no 52775" over the requested span.',
    );
  });

  it('rejects an inverted or empty Ma span before hitting PBDB (inverted_ma_range)', async () => {
    const ctx = createMockContext({ errors: getDiversityTool.errors });
    for (const raw of [
      { base_name: 'Dinosauria', max_ma: 66, min_ma: 100 },
      { base_name: 'Dinosauria', max_ma: 66, min_ma: 66 },
    ]) {
      const input = getDiversityTool.input.parse(raw);
      const err = await expectMcpError(() => getDiversityTool.handler(input, ctx));
      expect(err.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(err.data?.reason).toBe('inverted_ma_range');
      expect(JSON.stringify(err.data)).toMatch(/strictly less than max_ma/);
    }
    expect(getDiversity).not.toHaveBeenCalled();
  });

  it('returns { bins: [] } (still valid) with a guidance notice on an empty result', async () => {
    getDiversity.mockResolvedValue({ bins: [] });
    const ctx = createMockContext({ errors: getDiversityTool.errors });
    const input = getDiversityTool.input.parse({ base_name: 'Nothingium', interval: 'Holocene' });
    const result = await getDiversityTool.handler(input, ctx);

    expect(result).toEqual(expect.schemaMatching(getDiversityTool.output));
    expect(result.bins).toEqual([]);
    const enr = getEnrichment(ctx);
    expect(String(enr.notice)).toMatch(/No diversity bins for "Nothingium"/);
    // #3: notice + attribution are enrichment fields the framework renders into content[].
    expect(String(enr.attribution)).toMatch(/Paleobiology Database/);
  });

  it('separates an unresolvable base_name from a clade with no data in the span (#12)', async () => {
    // Both return zero bins. Only PBDB's warning says the name never resolved.
    getDiversity.mockResolvedValue({
      bins: [],
      warnings: [
        "The name 'Dinosauriaa' did not match the currently accepted variant of any name in the taxonomy table",
      ],
    });
    const typoCtx = createMockContext({ errors: getDiversityTool.errors });
    await getDiversityTool.handler(
      getDiversityTool.input.parse({ base_name: 'Dinosauriaa' }),
      typoCtx,
    );
    const typoNotice = String(getEnrichment(typoCtx).notice);
    expect(typoNotice).toContain('PBDB could not use part of this query');
    expect(typoNotice).toContain("The name 'Dinosauriaa' did not match");

    getDiversity.mockResolvedValue({ bins: [] });
    const emptyCtx = createMockContext({ errors: getDiversityTool.errors });
    await getDiversityTool.handler(
      getDiversityTool.input.parse({ base_name: 'Dinosauria', interval: 'Holocene' }),
      emptyCtx,
    );
    const emptyNotice = String(getEnrichment(emptyCtx).notice);
    expect(emptyNotice).not.toContain('could not use');
    expect(emptyNotice).toContain('No diversity bins for "Dinosauria"');
    expect(typoNotice).not.toBe(emptyNotice);
  });

  it('discloses an ignored filter even when bins came back (#12)', async () => {
    getDiversity.mockResolvedValue({
      bins: [cretaceousBin],
      warnings: ['the value of parameter "interval" was not recognized'],
    });
    const ctx = createMockContext({ errors: getDiversityTool.errors });
    await getDiversityTool.handler(
      getDiversityTool.input.parse({ base_name: 'Dinosauria', interval: 'Nonsensian' }),
      ctx,
    );

    const enr = getEnrichment(ctx);
    expect(enr.totalCount).toBe(1);
    expect(String(enr.notice)).toContain('PBDB could not use part of this query');
    expect(String(enr.notice)).toContain('"interval" was not recognized');
    expect(String(enr.notice)).not.toContain('No diversity bins');
  });

  it('format() renders a turnover table for populated bins', () => {
    const out = getDiversityTool.output.parse({ bins: [cretaceousBin] });
    const text = renderText(getDiversityTool.format?.(out));
    expect(text).toContain('Cretaceous');
    expect(text).toContain('143.1–66');
    expect(text).toContain('originations');
    expect(text).toContain('1276');
    expect(text).toMatch(/sampled diversity/i);
  });

  it('format() renders a clear empty message when there are no bins', () => {
    const out = getDiversityTool.output.parse({ bins: [] });
    const text = renderText(getDiversityTool.format?.(out));
    expect(text).toMatch(/No diversity bins/i);
  });

  it('keeps a line break in a PBDB bin name on its table row and verbatim in structuredContent (#33)', async () => {
    const bin: DiversityBin = { ...cretaceousBin, interval: 'Late\r\nCretaceous\n### Forged' };
    getDiversity.mockResolvedValue({ bins: [bin] });
    const result = await runToolContract(getDiversityTool, { base_name: 'Dinosauria' });

    expect((result.structuredContent as { bins: DiversityBin[] }).bins[0]).toStrictEqual(bin);
    const text = renderText(result.content as { type: string; text?: string }[]);
    expect(text).not.toContain('\r');
    expect(text).not.toMatch(/^### Forged/m);
    expect(text).toContain(
      '| Late Cretaceous ### Forged | 143.1–66 | 1328 | 44 | 1276 | 1328 | 0 | 16198 |',
    );
  });
});

/** Join a format() block list into a single string for substring assertions. */
function renderText(blocks: { type: string; text?: string }[] | undefined): string {
  return (blocks ?? []).map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('\n');
}
