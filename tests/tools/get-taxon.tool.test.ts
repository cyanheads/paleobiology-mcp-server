/**
 * @fileoverview Handler tests for paleobiology_get_taxon. Covers the happy path,
 * the declared error contracts (missing_selector, conflicting_selector,
 * taxon_not_found) with blank form-client selectors read as unset, the
 * upstream-4xx → clean-not-found reclassification (asserting NO statusCode /
 * requestId / responseBody leaks onto the agent-facing error), show_children,
 * sparse upstream payloads, the required-field fail-loud (a taxon missing
 * accepted_name or rank is rejected, not emitted), the PBDB attribution
 * enrichment, format() parity with upstream line breaks flattened in content[],
 * and output-schema conformance.
 *
 * The PBDB HTTP layer is never hit: getPbdbService() is mocked to a per-test
 * fake while isNotFoundError() (the real reclassification predicate) is kept
 * live via importActual, so the not-found remap is genuinely exercised.
 * @module tests/tools/get-taxon.tool
 */

import { JsonRpcErrorCode, McpError, notFound } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Taxon } from '@/services/pbdb/types.js';
import { expectMcpError } from '../helpers/expect-error.js';

const getTaxon = vi.fn();

vi.mock('@/services/pbdb/pbdb-service.js', async (importActual) => {
  const actual = await importActual<typeof import('@/services/pbdb/pbdb-service.js')>();
  return { ...actual, getPbdbService: () => ({ getTaxon }) };
});

const { getTaxonTool } = await import('@/mcp-server/tools/definitions/get-taxon.tool.js');

/** A fully-populated normalized taxon — what the service returns on the happy path. */
function fullTaxon(): Taxon {
  return {
    taxon_no: 54833,
    name: 'Tyrannosaurus',
    accepted_no: 54833,
    accepted_rank: 'genus',
    accepted_name: 'Tyrannosaurus',
    rank: 'genus',
    parent_no: 92294,
    parent_name: 'Tyrannosaurini',
    classification: { class: 'Reptilia', family: 'Tyrannosauridae' },
    extant: false,
    occurrence_count: 86,
    range: {
      first_appearance: { max_ma: 83.6, min_ma: 72.2, interval: 'Campanian' },
      last_appearance: { max_ma: 72.2, min_ma: 66, interval: 'Maastrichtian' },
    },
  };
}

describe('paleobiology_get_taxon', () => {
  beforeEach(() => {
    getTaxon.mockReset();
  });

  it('resolves a taxon by name into the full output shape', async () => {
    getTaxon.mockResolvedValue(fullTaxon());
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({ name: 'Tyrannosaurus' });
    const result = await getTaxonTool.handler(input, ctx);

    expect(result).toEqual(expect.schemaMatching(getTaxonTool.output));
    expect(result).toMatchObject({
      taxon_no: 54833,
      accepted_name: 'Tyrannosaurus',
      rank: 'genus',
      extant: false,
      occurrence_count: 86,
      first_appearance: { interval: 'Campanian' },
      last_appearance: { interval: 'Maastrichtian' },
    });
    // The service received the name selector, not a taxon_no.
    expect(getTaxon).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Tyrannosaurus', showChildren: false }),
      ctx,
    );
  });

  it('emits the PBDB attribution enrichment, like every other PBDB-backed tool', async () => {
    getTaxon.mockResolvedValue(fullTaxon());
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({ name: 'Tyrannosaurus' });
    await getTaxonTool.handler(input, ctx);

    expect(String(getEnrichment(ctx).attribution)).toMatch(/Paleobiology Database/);
    expect(String(getEnrichment(ctx).attribution)).toMatch(/CC0 1\.0/);
    // The trailer label is what renders it as `**Source:**` for content[]-only clients.
    expect(getTaxonTool.enrichmentTrailer?.attribution?.label).toBe('Source');
  });

  it('forwards taxon_no and show_children to the service', async () => {
    const withChildren = fullTaxon();
    withChildren.children = [
      { taxon_no: 67659, name: 'Tarbosaurus', rank: 'genus', occurrence_count: 40 },
    ];
    withChildren.children_offset = 0;
    withChildren.children_truncated = false;
    getTaxon.mockResolvedValue(withChildren);
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({ taxon_no: 54833, show_children: true });
    const result = await getTaxonTool.handler(input, ctx);

    expect(getTaxon).toHaveBeenCalledWith(
      { taxonNo: 54833, showChildren: true, childrenOffset: 0 },
      ctx,
    );
    expect(result.children).toHaveLength(1);
    expect(result.children?.[0]).toMatchObject({ taxon_no: 67659, name: 'Tarbosaurus' });
  });

  it('discloses a truncated child list and names the next children_offset (#15)', async () => {
    // A taxon with more immediate children than one page holds: the page must not
    // read as the complete list on either output surface.
    const big = fullTaxon();
    big.accepted_name = 'Turritella';
    big.name = 'Turritella';
    big.children = childPage(200, 0);
    big.children_offset = 0;
    big.children_truncated = true;
    getTaxon.mockResolvedValue(big);
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({ taxon_no: 10637, show_children: true });
    const result = await getTaxonTool.handler(input, ctx);

    expect(result).toEqual(expect.schemaMatching(getTaxonTool.output));
    expect(result.children).toHaveLength(200);
    expect(result.children_truncated).toBe(true);
    expect(result.children_offset).toBe(0);
    expect(String(getEnrichment(ctx).notice)).toBe(
      'Showing immediate children 1–200 of Turritella; more remain. ' +
        'Advance children_offset to 200 for the next page.',
    );
    // content[]-only clients see the same verdict, not just a bare list of 200.
    const text = renderText(getTaxonTool.format?.(result));
    expect(text).toContain(
      '**children page:** children_offset 0, through child 200 — children_truncated: yes, more remain. Re-call with children_offset 200.',
    );
  });

  it('reports a complete child list as complete (#15)', async () => {
    const small = fullTaxon();
    small.children = childPage(3, 0);
    small.children_offset = 0;
    small.children_truncated = false;
    getTaxon.mockResolvedValue(small);
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({ taxon_no: 54833, show_children: true });
    const result = await getTaxonTool.handler(input, ctx);

    expect(result.children_truncated).toBe(false);
    // No notice: nothing was hidden, so there is nothing to warn about.
    expect(getEnrichment(ctx).notice).toBeUndefined();
    const text = renderText(getTaxonTool.format?.(result));
    expect(text).toContain(
      '**children page:** children_offset 0, through child 3 — children_truncated: no, this page reaches the end of the child list.',
    );
  });

  it.each([true, false])(
    'preserves homonym and child paging guidance together (truncated %s)',
    async (truncated) => {
      getTaxon.mockResolvedValue({
        ...fullTaxon(),
        homonyms: [
          { taxon_no: 2, name: 'Other\n### name', rank: 'genus', class: 'Class\n### line' },
        ],
        children: truncated ? childPage(200, 0) : [],
        children_offset: truncated ? 0 : 400,
        children_truncated: truncated,
      });
      const result = await runToolContract(getTaxonTool, {
        name: 'Tyrannosaurus',
        show_children: true,
        children_offset: truncated ? 0 : 400,
      });
      const page = truncated ? 'Advance children_offset to 200' : 'Lower children_offset';
      expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining(page));
      expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining('base_id'));
      expect(result.structuredContent).toMatchObject({
        homonyms: [{ name: 'Other\n### name', class: 'Class\n### line' }],
      });
      const text = renderText(result.content);
      expect(text).toContain(page);
      expect(text).toContain('base_id');
      expect(text).toContain('Other ### name');
      expect(text).toContain('Class ### line');
      expect(text).not.toMatch(/^###/m);
    },
  );

  it.each([true, false])(
    'names the matched taxon in child paging notices (truncated %s)',
    async (truncated) => {
      const taxon = fullTaxon();
      taxon.name = 'Matched name';
      taxon.accepted_name = 'Accepted name';
      taxon.children = truncated ? childPage(1, 0) : [];
      taxon.children_offset = truncated ? 0 : 400;
      taxon.children_truncated = truncated;
      getTaxon.mockResolvedValue(taxon);
      const result = await runToolContract(getTaxonTool, {
        taxon_no: taxon.taxon_no,
        show_children: true,
        children_offset: taxon.children_offset,
      });
      expect(result.structuredContent).toMatchObject({
        notice: expect.stringContaining('of Matched name'),
      });
      const text = renderText(result.content as { type: string; text?: string }[]);
      expect(text).toContain('of Matched name');
      expect(text).not.toContain('of Accepted name');
    },
  );

  it('threads children_offset to the service and reports the second page (#15)', async () => {
    const page2 = fullTaxon();
    page2.children = childPage(127, 200);
    page2.children_offset = 200;
    page2.children_truncated = false;
    getTaxon.mockResolvedValue(page2);
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({
      taxon_no: 10637,
      show_children: true,
      children_offset: 200,
    });
    const result = await getTaxonTool.handler(input, ctx);

    expect(getTaxon).toHaveBeenCalledWith(
      { taxonNo: 10637, showChildren: true, childrenOffset: 200 },
      ctx,
    );
    expect(result.children_offset).toBe(200);
    expect(result.children?.[0]).toMatchObject({ taxon_no: 900_200 });
    expect(getEnrichment(ctx).notice).toBeUndefined();
    expect(renderText(getTaxonTool.format?.(result))).toContain(
      'children_offset 200, through child 327',
    );
  });

  it('reports an empty child page past the end as a paging overshoot (#15)', async () => {
    const past = fullTaxon();
    past.children = [];
    past.children_offset = 1000;
    past.children_truncated = false;
    getTaxon.mockResolvedValue(past);
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({
      taxon_no: 10637,
      show_children: true,
      children_offset: 1000,
    });
    const result = await getTaxonTool.handler(input, ctx);

    expect(result.children).toEqual([]);
    expect(String(getEnrichment(ctx).notice)).toBe(
      'No immediate children at children_offset 1000 — the child list of Tyrannosaurus ends before it. ' +
        'Lower children_offset (0 starts at the first child).',
    );
  });

  it('omits the children fields entirely when show_children was false', async () => {
    getTaxon.mockResolvedValue(fullTaxon());
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({ name: 'Tyrannosaurus' });
    const result = await getTaxonTool.handler(input, ctx);

    // No child lookup ran, so there is no page to describe — don't imply one.
    expect(result).not.toHaveProperty('children');
    expect(result).not.toHaveProperty('children_offset');
    expect(result).not.toHaveProperty('children_truncated');
    expect(getEnrichment(ctx).notice).toBeUndefined();
    expect(renderText(getTaxonTool.format?.(result))).not.toContain('children page');
    // children_offset is not forwarded when no child lookup was requested.
    expect(getTaxon).toHaveBeenCalledWith(
      expect.not.objectContaining({ childrenOffset: expect.anything() }),
      ctx,
    );
  });

  it('throws missing_selector when neither name nor taxon_no is given', async () => {
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({});
    await expect(getTaxonTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.InvalidParams,
      data: { reason: 'missing_selector' },
    });
    // The service must never be called when the selector is missing.
    expect(getTaxon).not.toHaveBeenCalled();
  });

  // 38613 is Tyrannosaurus. PBDB answers any name + id pair with a 400 the service
  // reads as not-found, so the pair is rejected whether or not the two agree.
  it.each([
    ['disagree', 'Triceratops'],
    ['agree', 'Tyrannosaurus'],
  ])(
    'rejects name + taxon_no that %s with conflicting_selector, before any PBDB request (#22)',
    async (_label, name) => {
      const result = await runToolContract(getTaxonTool, { name, taxon_no: 38613 });

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.InvalidParams,
          message: `Got name "${name}" and taxon_no 38613 — provide one selector, not both.`,
          data: {
            reason: 'conflicting_selector',
            recovery: {
              hint: 'Send taxon_no alone when the id is already resolved, or name alone when working from a name — drop the other and retry.',
            },
          },
        },
      });
      expect(getTaxon).not.toHaveBeenCalled();
    },
  );

  it('reads a whitespace-only name as unset: missing_selector, no PBDB request (#22)', async () => {
    const result = await runToolContract(getTaxonTool, { name: '   ' });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.InvalidParams,
        data: {
          reason: 'missing_selector',
          recovery: {
            hint: 'Provide either a taxon name or a positive integer taxon_no to identify the taxon.',
          },
        },
      },
    });
    expect(getTaxon).not.toHaveBeenCalled();
  });

  it('resolves by taxon_no when name arrives blank (#22)', async () => {
    getTaxon.mockResolvedValue(fullTaxon());
    const result = await runToolContract(getTaxonTool, { name: '', taxon_no: 38613 });

    expect(result.isError).toBeFalsy();
    expect(getTaxon).toHaveBeenCalledWith(
      { taxonNo: 38613, showChildren: false },
      expect.anything(),
    );
  });

  it('remaps a service not-found to the taxon_not_found contract reason', async () => {
    getTaxon.mockRejectedValue(notFound('No PBDB taxon matched the name "Notataxon".'));
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({ name: 'Notataxon' });
    await expect(getTaxonTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'taxon_not_found' },
    });
  });

  it('declares taxon_not_found below error severity, missing_selector at the default', () => {
    // A name that resolves to nothing is an ordinary lookup answer, not an
    // incident — it stays out of the error stream operators alert on. The
    // caller-input guard keeps the default error level.
    const entries: readonly { reason: string; severity?: string }[] = getTaxonTool.errors ?? [];
    expect(entries.find((e) => e.reason === 'taxon_not_found')?.severity).toBe('info');
    expect(entries.find((e) => e.reason === 'missing_selector')?.severity).toBeUndefined();
  });

  it('emits a typed not-found that does NOT leak the raw upstream status/requestId', async () => {
    // Simulate what reaches the handler after the service reclassified a PBDB
    // HTTP 400 — the service throws a clean notFound carrying only its reason.
    // The handler remaps it; the resulting error must expose the contract reason
    // and recovery, never the upstream statusCode / responseBody / requestId.
    getTaxon.mockRejectedValue(notFound('PBDB found no match during getTaxon.'));
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({ name: 'Bogusname' });

    const err = await expectMcpError(() => getTaxonTool.handler(input, ctx));
    expect(err.code).toBe(JsonRpcErrorCode.NotFound);
    expect(err.data?.reason).toBe('taxon_not_found');
    // Hardening regression: none of the raw HTTP plumbing fields may surface.
    expect(err.data).not.toHaveProperty('statusCode');
    expect(err.data).not.toHaveProperty('statusText');
    expect(err.data).not.toHaveProperty('responseBody');
    expect(err.data).not.toHaveProperty('requestId');
    // A recovery hint should still reach the wire for the agent's next move.
    expect(JSON.stringify(err.data)).toMatch(/spelling|higher rank|taxon_no/i);
  });

  it('rethrows a non-not-found service error unchanged (no spurious remap)', async () => {
    const upstream = new McpError(JsonRpcErrorCode.ServiceUnavailable, 'PBDB is down.');
    getTaxon.mockRejectedValue(upstream);
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({ name: 'Tyrannosaurus' });
    await expect(getTaxonTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      message: 'PBDB is down.',
    });
  });

  it('tolerates a sparse extant taxon — empty appearance windows, no fabricated counts', async () => {
    const sparse: Taxon = {
      taxon_no: 36651,
      name: 'Homo',
      accepted_no: 36651,
      accepted_rank: 'genus',
      accepted_name: 'Homo',
      rank: 'genus',
      classification: {},
      extant: true,
      range: { first_appearance: {}, last_appearance: {} },
    };
    getTaxon.mockResolvedValue(sparse);
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({ name: 'Homo' });
    const result = await getTaxonTool.handler(input, ctx);

    expect(result).toEqual(expect.schemaMatching(getTaxonTool.output));
    expect(result.extant).toBe(true);
    expect(result).not.toHaveProperty('occurrence_count');
    expect(result.first_appearance).toEqual({});
    // format() must render the unknown windows honestly, not invent ages.
    const text = renderText(getTaxonTool.format?.(result));
    expect(text).toContain('age unknown');
    expect(text).toContain('extant:** yes');
  });

  it('fails loud when PBDB returns a taxon without an accepted name or rank', async () => {
    // accepted_name and rank are required outputs — a record missing either is
    // unusable, so the handler throws rather than emit an incomplete taxon.
    const noRank: Taxon = {
      taxon_no: 54833,
      accepted_name: 'Tyrannosaurus',
      classification: {},
      extant: false,
      range: { first_appearance: {}, last_appearance: {} },
    };
    getTaxon.mockResolvedValue(noRank);
    const ctx = createMockContext({ errors: getTaxonTool.errors });
    const input = getTaxonTool.input.parse({ taxon_no: 54833 });
    await expect(getTaxonTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      message:
        'PBDB returned taxon 54833 without complete matched and accepted identities or ranks.',
    });
  });

  it('format() renders ids, classification, and FAD/LAD windows', () => {
    const out = getTaxonTool.output.parse({
      taxon_no: 54833,
      name: 'Tyrannosaurus',
      accepted_no: 54833,
      accepted_rank: 'genus',
      accepted_name: 'Tyrannosaurus',
      rank: 'genus',
      classification: { class: 'Reptilia', family: 'Tyrannosauridae' },
      extant: false,
      occurrence_count: 86,
      first_appearance: { max_ma: 83.6, min_ma: 72.2, interval: 'Campanian' },
      last_appearance: { max_ma: 72.2, min_ma: 66, interval: 'Maastrichtian' },
    });
    const text = renderText(getTaxonTool.format?.(out));
    expect(text).toContain('taxon_no:** 54833');
    expect(text).toContain('Tyrannosaurus');
    expect(text).toContain('Tyrannosauridae');
    expect(text).toContain('Campanian');
    expect(text).toContain('83.6–72.2 Ma');
    expect(text).toContain('extant:** no (extinct)');
  });

  it('keeps line breaks in PBDB text on their content[] line and verbatim in structuredContent (#33)', async () => {
    const taxon: Taxon = {
      taxon_no: 54833,
      name: 'Tyrannosaurus\n### Forged',
      accepted_no: 54833,
      accepted_rank: 'genus',
      accepted_name: 'Tyrannosaurus\n### Forged',
      rank: 'genus\r\n- forged',
      parent_no: 92294,
      parent_name: 'Tyrannosaurini\r',
      classification: { class: 'Reptilia\n### Forged', family: 'Tyrannosauridae\r\n' },
      extant: false,
      range: {
        first_appearance: { max_ma: 83.6, min_ma: 72.2, interval: 'Campanian\n> forged' },
        last_appearance: { max_ma: 72.2, min_ma: 66, interval: 'Late\r\nMaastrichtian' },
      },
      children: [
        {
          taxon_no: 1,
          name: 'Tarbosaurus\n### Forged',
          rank: 'genus\n- forged',
          synonym_of: 'Tyrannosaurus\r\nrex',
        },
      ],
      children_offset: 0,
      children_truncated: true,
    };
    getTaxon.mockResolvedValue(taxon);
    const result = await runToolContract(getTaxonTool, { taxon_no: 54833, show_children: true });

    expect(result.structuredContent).toMatchObject({
      accepted_name: taxon.accepted_name,
      rank: taxon.rank,
      parent_name: taxon.parent_name,
      classification: taxon.classification,
      first_appearance: taxon.range.first_appearance,
      last_appearance: taxon.range.last_appearance,
      children: taxon.children,
      notice: expect.stringContaining('Tyrannosaurus\n### Forged'),
    });
    const text = renderText(result.content as { type: string; text?: string }[]);
    expect(text).not.toContain('\r');
    expect(text).not.toMatch(/^(#+|-|>) ?[Ff]orged/m);
    expect(text).toContain(
      [
        '## Tyrannosaurus ### Forged',
        '**taxon_no:** 54833 | **rank:** genus - forged | **extant:** no (extinct)',
        '**accepted:** Tyrannosaurus ### Forged (#54833, genus)',
        '**parent:** Tyrannosaurini (#92294)',
        '**classification:** class: Reptilia ### Forged › family: Tyrannosauridae',
        '**first appearance:** Campanian > forged (83.6–72.2 Ma)',
        '**last appearance:** Late Maastrichtian (72.2–66 Ma)',
        '',
        '**children (1):**',
        '- Tarbosaurus ### Forged (#1, genus - forged, synonym of Tyrannosaurus rex)',
      ].join('\n'),
    );
    expect(text).toContain(
      '> Showing immediate children 1–1 of Tyrannosaurus\n> ### Forged; more remain.',
    );
  });
});

/** A page of `count` child stubs numbered from `offset`, as the service would return them. */
function childPage(count: number, offset: number): NonNullable<Taxon['children']> {
  return Array.from({ length: count }, (_, i) => ({
    taxon_no: 900_000 + offset + i,
    name: `Child ${offset + i}`,
    rank: 'species',
  }));
}

/** Join a format() block list into a single string for substring assertions. */
function renderText(blocks: { type: string; text?: string }[] | undefined): string {
  return (blocks ?? []).map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('\n');
}
