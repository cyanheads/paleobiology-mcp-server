/**
 * @fileoverview Occurrence staging through the real DuckDB canvas and tool contracts.
 * The upstream search boundary supplies deterministic rows; staging, SQL,
 * schema validation, formatting, and canvas cleanup all run unmocked.
 * @module tests/tools/occurrence-canvas
 */

import {
  CanvasIdSchema,
  CanvasRegistry,
  DataCanvas,
  DEFAULT_CANVAS_REGISTRY_OPTIONS,
  DuckdbProvider,
} from '@cyanheads/mcp-ts-core/canvas';
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import {
  createFetchMock,
  createMockContext,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataframeDescribeTool } from '@/mcp-server/tools/definitions/dataframe-describe.tool.js';
import { dataframeDropTool } from '@/mcp-server/tools/definitions/dataframe-drop.tool.js';
import { dataframeQueryTool } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { searchOccurrencesTool } from '@/mcp-server/tools/definitions/search-occurrences.tool.js';
import { setCanvas } from '@/services/canvas-accessor.js';
import * as pbdb from '@/services/pbdb/pbdb-service.js';
import type { Occurrence, PbdbSearchMeta } from '@/services/pbdb/types.js';

let canvas: DataCanvas;
const context = createMockContext();
const SCHEMA_SNIFF_ROWS = 100;

/** A real DuckDB canvas, optionally capped at `maxCanvasesPerTenant`. */
function makeCanvas(maxCanvasesPerTenant?: number): DataCanvas {
  const provider = new DuckdbProvider({
    defaultRowLimit: 1000,
    exportRootPath: '.cache/canvas-test-exports',
    memoryLimitMb: 64,
    schemaSniffRows: SCHEMA_SNIFF_ROWS,
  });
  const registry =
    maxCanvasesPerTenant === undefined
      ? new CanvasRegistry(provider)
      : new CanvasRegistry(provider, {
          ...DEFAULT_CANVAS_REGISTRY_OPTIONS,
          maxCanvasesPerTenant,
          sweeperIntervalMs: 0,
        });
  return new DataCanvas(provider, registry);
}

/** Swap the suite canvas for one capped at `max` canvases per tenant. */
async function capCanvasesAt(max: number): Promise<void> {
  await canvas.shutdown(context);
  canvas = makeCanvas(max);
  setCanvas(canvas);
}

/** Answer every occurrence search with these rows and upstream metadata. */
function serve(rows: Occurrence[], meta: PbdbSearchMeta = { recordsFound: rows.length }): void {
  vi.spyOn(pbdb.getPbdbService(), 'searchOccurrences')
    .mockClear()
    .mockImplementation(async (filter) => ({
      rows: rows.slice(filter.offset, filter.offset + filter.limit),
      meta,
    }));
  vi.spyOn(pbdb.getPbdbService(), 'searchOccurrenceSet')
    .mockClear()
    .mockImplementation(async () => ({
      rows,
      meta,
    }));
}

/** Request a partial page of matches; returns the staged handle and canvas id. */
async function stageSpill(count = 500, limit = 100) {
  serve(wideRows(count));
  const handle = searchOccurrencesTool.output.parse(
    (await runToolContract(searchOccurrencesTool, { base_name: 'Dinosauria', limit }))
      .structuredContent,
  );
  return { handle, canvasId: CanvasIdSchema.parse(handle.canvas_id) };
}

/** Run SQL on a canvas through dataframe_query; returns its structuredContent. */
async function query<Row>(canvasId: string, sql: string) {
  return (await runToolContract(dataframeQueryTool, { canvas_id: canvasId, sql }))
    .structuredContent as { rows: Row[]; row_count: number; notice?: string };
}

/** Wide records exercise complete inline rows and staged string columns. */
const wideRows = (count: number): Occurrence[] =>
  Array.from({ length: count }, (_, i) => ({
    occurrence_no: i + 1,
    formation: 'X'.repeat(1000),
    max_ma: 70,
    min_ma: 66,
  }));

const fiveRexes: Occurrence[] = Array.from({ length: 5 }, (_, i) => ({
  occurrence_no: 139292 + i,
  accepted_name: 'Tyrannosaurus rex',
  max_ma: 72.2,
  min_ma: 66,
}));

beforeEach(() => {
  canvas = makeCanvas();
  setCanvas(canvas);
  pbdb.initPbdbService(parseConfig());
});

afterEach(async () => {
  setCanvas(undefined);
  vi.restoreAllMocks();
  await canvas.shutdown(context);
});

it.each(['latest', 'original'] as const)(
  'stages the %s identification with its publication and assignments',
  async (identification) => {
    const latest = identification === 'latest';
    const records = [
      { occurrence_no: '1', time_bins: '-' },
      {
        occurrence_no: '2',
        identified_name: 'Mesodma <small sp.>',
        reference_no: latest ? '4218' : '4205',
        ...(latest ? { reid_no: '22878' } : {}),
        difference: 'rank change, species not entered',
        time_bins: 'Givetian, Frasnian',
        lithology1: 'sandstone',
        lithology2: '"shale"',
        environment: '"channel"',
      },
    ];
    const http = createFetchMock([
      {
        match: /\/occs\/list\.json/,
        respond: (request) =>
          Response.json({
            records: records.slice(0, Number(new URL(request.url).searchParams.get('limit'))),
            records_found: 2,
          }),
      },
    ]);
    http.install();
    try {
      const result = await runToolContract(searchOccurrencesTool, {
        identification,
        reference_no: latest ? 4218 : 4205,
        collection_name: 'East of Huxley',
        match_name: 'Mesodma%',
        timerule: 'overlap',
        limit: 1,
        table_name: 'samples',
      });
      expect(result.structuredContent).toMatchObject({
        spilled: true,
        row_count: 2,
        occurrences: [{ occurrence_no: 1 }],
      });
      expect(http.calls).toHaveLength(2);
      for (const { request } of http.calls) {
        const params = new URL(request.url).searchParams;
        expect(params.get('idtype')).toBe(latest ? 'latest' : 'orig');
        expect(params.get('ref_id')).toBe(latest ? '4218' : '4205');
        expect(params.get('coll_match')).toBe('East of Huxley');
        expect(params.get('match_name')).toBe('Mesodma%');
        expect(params.get('timerule')).toBe('overlap');
        expect(params.get('show')?.split(',')).toEqual(
          expect.arrayContaining(['timebins', 'lith', 'env']),
        );
      }
      const canvasId = CanvasIdSchema.parse(
        searchOccurrencesTool.output.parse(result.structuredContent).canvas_id,
      );
      const table = await query(
        canvasId,
        'SELECT identified_name, reference_no, reid_no, name_status, time_bins, lithology, secondary_lithology, environment FROM samples ORDER BY occurrence_no',
      );
      expect(table.rows).toEqual([
        {
          identified_name: null,
          reference_no: null,
          reid_no: null,
          name_status: null,
          time_bins: null,
          lithology: null,
          secondary_lithology: null,
          environment: null,
        },
        {
          identified_name: 'Mesodma <small sp.>',
          reference_no: latest ? '4218' : '4205',
          reid_no: latest ? '22878' : null,
          name_status: 'rank change, species not entered',
          time_bins: 'Givetian, Frasnian',
          lithology: 'sandstone',
          secondary_lithology: 'shale',
          environment: 'channel',
        },
      ]);
      const bins = await query(
        canvasId,
        "SELECT trim(unnest(string_split(time_bins, ','))) AS stage FROM samples ORDER BY stage",
      );
      expect(bins.rows).toEqual([{ stage: 'Frasnian' }, { stage: 'Givetian' }]);
    } finally {
      http.restore();
    }
  },
);

it('preserves a staging-only warning on both surfaces', async () => {
  serve(fiveRexes);
  vi.mocked(pbdb.getPbdbService().searchOccurrenceSet).mockResolvedValueOnce({
    rows: fiveRexes,
    meta: { recordsFound: 5, warnings: ['set warning'] },
  });
  const result = await runToolContract(searchOccurrencesTool, {
    base_name: 'Dinosauria',
    limit: 1,
  });
  expect(result.structuredContent).toMatchObject({
    spilled: true,
    notice: expect.stringContaining('set warning'),
  });
  expect(JSON.stringify(result.content)).toContain('set warning');
});

it('renders overlapping page and staging warnings once in first-seen order', async () => {
  serve(fiveRexes, { recordsFound: 5, warnings: ['page only', 'shared'] });
  vi.mocked(pbdb.getPbdbService().searchOccurrenceSet).mockResolvedValueOnce({
    rows: fiveRexes,
    meta: { recordsFound: 5, warnings: ['shared', 'set only', 'shared'] },
  });
  const result = await runToolContract(searchOccurrencesTool, {
    base_name: 'Dinosauria',
    limit: 1,
  });
  for (const surface of [result.structuredContent, result.content]) {
    const wire = JSON.stringify(surface);
    expect(wire.match(/shared/g)).toHaveLength(1);
    expect(wire.match(/Correct or remove the named value/g)).toHaveLength(1);
    expect(wire).toContain('page only; shared; set only');
  }
});

it('keeps distinct named tables through case-insensitive replacement, rollback and drop', async () => {
  await capCanvasesAt(1);
  serve(wideRows(5));
  const search = { base_name: 'Tyrannosaurus', limit: 1 };
  const first = await runToolContract(searchOccurrencesTool, { ...search, table_name: 'Rex' });
  const canvas_id = CanvasIdSchema.parse(
    searchOccurrencesTool.output.parse(first.structuredContent).canvas_id,
  );
  expect(first.structuredContent).toMatchObject({ table_name: 'Rex', row_count: 5 });
  expect(JSON.stringify(first.content)).toContain('Rex');
  const compare = 'SELECT COUNT(*) AS n FROM Rex JOIN other USING (occurrence_no)';
  serve(wideRows(3));
  const second = await runToolContract(searchOccurrencesTool, {
    ...search,
    canvas_id,
    table_name: 'other',
  });
  expect(second.structuredContent).toMatchObject({ table_name: 'other', row_count: 3 });
  const listed = await runToolContract(dataframeDescribeTool, { canvas_id });
  expect(listed.structuredContent).toMatchObject({
    tables: expect.arrayContaining([
      expect.objectContaining({ name: 'Rex', row_count: 5 }),
      expect.objectContaining({ name: 'other', row_count: 3 }),
    ]),
  });
  expect(JSON.stringify(listed.content)).toContain('other');
  const joined = await runToolContract(dataframeQueryTool, { canvas_id, sql: compare });
  expect(joined.structuredContent).toMatchObject({ rows: [{ n: '3' }] });
  expect(JSON.stringify(joined.content)).toContain('3');

  serve([...wideRows(2), { occurrence_no: null as never }]);
  const replace = { ...search, canvas_id, table_name: 'rex' };
  const failed = await runToolContract(searchOccurrencesTool, replace);
  expect(failed.isError).toBe(true);
  expect(await query(canvas_id, compare)).toMatchObject({ rows: [{ n: '3' }] });
  serve(wideRows(2));
  const replaced = await runToolContract(searchOccurrencesTool, replace);
  expect(replaced.structuredContent).toMatchObject({ table_name: 'rex', row_count: 2 });
  expect(await query(canvas_id, compare)).toMatchObject({ rows: [{ n: '2' }] });
  const dropped = await runToolContract(dataframeDropTool, { canvas_id, table_name: 'rex' });
  expect(dropped.structuredContent).toMatchObject({ dropped: true });
  expect(JSON.stringify(dropped.content)).toContain('rex');
  expect(await query(canvas_id, 'SELECT COUNT(*) AS n FROM other')).toMatchObject({
    rows: [{ n: '3' }],
  });
  expect(canvas.countForTenant(context)).toBe(1);
});

it.each([
  {
    mode: 'empty',
    count: 0,
    offset: 0,
    limit: 1,
    hint: 'No occurrences matched base_name=Dinosauria.',
  },
  { mode: 'past end', count: 2, offset: 3, limit: 1, hint: 'Offset 3 is past the end' },
  { mode: 'complete', count: 2, offset: 0, limit: 2 },
  { mode: 'later', count: 3, offset: 1, limit: 1, hint: 'Advance offset to 2' },
  { mode: 'below threshold', count: 30, offset: 0, hint: 'Advance offset to 25' },
  { mode: 'disabled', count: 2, offset: 0, limit: 1, hint: 'Advance offset to 1' },
  { mode: 'timeout', count: 2, offset: 0, limit: 1, hint: 'PBDB timed out' },
  { mode: 'unavailable', count: 2, offset: 0, limit: 1, hint: 'Retry this first page' },
])(
  'discloses a named table left unstaged ($mode)',
  async ({ mode, count, offset, limit, hint }) => {
    serve(wideRows(count), { recordsFound: count, warnings: ['page warning'] });
    if (mode === 'disabled') setCanvas(undefined);
    const acquire = vi.spyOn(canvas, 'acquire');
    const stage = vi.mocked(pbdb.getPbdbService().searchOccurrenceSet);
    const fallback = mode === 'timeout' || mode === 'unavailable';
    if (fallback) {
      const code =
        mode === 'timeout' ? JsonRpcErrorCode.Timeout : JsonRpcErrorCode.ServiceUnavailable;
      stage.mockRejectedValueOnce(new McpError(code, mode));
    }
    const result = await runToolContract(searchOccurrencesTool, {
      base_name: 'Dinosauria',
      table_name: 'target',
      offset,
      limit,
    });
    expect(result.structuredContent).toMatchObject({ spilled: false });
    expect(result.structuredContent).not.toHaveProperty('table_name');
    expect(result.structuredContent).not.toHaveProperty('canvas_id');
    for (const surface of [result.structuredContent, result.content]) {
      const wire = JSON.stringify(surface);
      expect(wire).toContain('did not stage table');
      expect(wire).toContain('target');
      expect(wire).toContain('page warning');
      if (hint) expect(wire).toContain(hint);
    }
    expect(acquire).toHaveBeenCalledTimes(fallback ? 1 : 0);
    expect(stage).toHaveBeenCalledTimes(fallback ? 1 : 0);
    expect(canvas.countForTenant(context)).toBe(0);
  },
);

it('checks table names and selectors before PBDB or canvas acquisition', async () => {
  serve(fiveRexes);
  const acquire = vi.spyOn(canvas, 'acquire');
  const search = { base_name: 'Dinosauria', limit: 1 };
  for (const table_name of ['9abc', 'has-dash', ' padded ', 'abc\n', 'A'.repeat(64)]) {
    expect(searchOccurrencesTool.input.safeParse({ ...search, table_name }).success).toBe(false);
  }
  const reserved = await runToolContract(searchOccurrencesTool, {
    ...search,
    table_name: 'SeLeCt',
  });
  expect(reserved.structuredContent).toMatchObject({
    error: {
      data: {
        reason: 'identifier_reserved',
        recovery: { hint: expect.stringContaining('SQL keyword') },
      },
    },
  });
  expect(JSON.stringify(reserved.content)).toContain('SQL keyword');
  const missing = await runToolContract(searchOccurrencesTool, { table_name: 'only_table' });
  expect(missing.structuredContent).toMatchObject({
    error: { data: { reason: 'missing_filter' } },
  });
  expect(pbdb.getPbdbService().searchOccurrences).not.toHaveBeenCalled();
  expect(acquire).not.toHaveBeenCalled();
  const name = `_${'A'.repeat(62)}`;
  const valid = await runToolContract(searchOccurrencesTool, { ...search, table_name: name });
  expect(valid.structuredContent).toMatchObject({ table_name: name });
  const blank = await runToolContract(searchOccurrencesTool, { ...search, table_name: '  ' });
  expect(blank.structuredContent).toMatchObject({
    table_name: expect.stringMatching(/^occurrences_/),
  });
});

it.each([true, false])(
  'keeps the same selection on page and set (staging success=%s)',
  async (success) => {
    serve(fiveRexes, { recordsFound: 5, warnings: ['locality warning'] });
    const service = pbdb.getPbdbService();
    if (!success)
      vi.mocked(service.searchOccurrenceSet).mockRejectedValueOnce(
        new McpError(JsonRpcErrorCode.ServiceUnavailable, 'Unavailable'),
      );
    const result = await runToolContract(searchOccurrencesTool, {
      base_name: 'Dinosauria',
      interval: 'Maastrichtian',
      min_ma: 0,
      limit: 1,
      timerule: 'overlap',
      preservation: ['regular', 'form'],
      id_quality: 'certain',
    });
    expect(result.structuredContent).toMatchObject({
      spilled: success,
      row_count: success ? 5 : 1,
    });
    for (const method of [service.searchOccurrences, service.searchOccurrenceSet]) {
      expect(method).toHaveBeenCalledWith(
        expect.objectContaining({
          timerule: 'overlap',
          preservation: ['regular', 'form'],
          idQuality: 'certain',
        }),
        expect.anything(),
      );
    }
    for (const part of [
      'timerule=overlap',
      'Advance offset to 1',
      'locality warning',
      'interval takes precedence over min_ma=0.',
      success ? 'all 5 matching occurrences' : 'Retry this first page',
    ]) {
      expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(part) });
      expect(JSON.stringify(result.content)).toContain(part);
    }
  },
);

it('preserves fractional ages and coordinates after an integral preview', async () => {
  const fractionalId = SCHEMA_SNIFF_ROWS + 1;
  const rows: Occurrence[] = Array.from({ length: SCHEMA_SNIFF_ROWS }, (_, i) => ({
    occurrence_no: i + 1,
    max_ma: 70,
    min_ma: 66,
    lng: -110,
    lat: 45,
  }));
  rows.push({ occurrence_no: fractionalId, max_ma: 70, min_ma: 66.25, lng: -110.75, lat: 45.125 });
  serve(rows);

  const staged = await runToolContract(searchOccurrencesTool, {
    base_name: 'Dinosauria',
    limit: SCHEMA_SNIFF_ROWS,
  });
  expect(staged.isError).not.toBe(true);
  const handle = searchOccurrencesTool.output.parse(staged.structuredContent);
  expect(handle.spilled).toBe(true);
  expect(handle.row_count).toBe(fractionalId);
  const queried = await runToolContract(dataframeQueryTool, {
    canvas_id: CanvasIdSchema.parse(handle.canvas_id),
    sql: `SELECT min_ma, lng, lat FROM ${handle.table_name} WHERE occurrence_no = ${fractionalId}`,
  });
  expect(queried.isError).not.toBe(true);
  expect(queried.structuredContent).toMatchObject({
    rows: [{ min_ma: 66.25, lng: -110.75, lat: 45.125 }],
  });
  expect(JSON.stringify(queried.content)).toContain('66.25');
});

it('keeps nullable text abundance columns first populated beyond schema inference', async () => {
  const rows = wideRows(SCHEMA_SNIFF_ROWS);
  rows.push(
    { occurrence_no: 101, abund_value: '30.30', abund_unit: '%-volume' },
    { occurrence_no: 102, abund_value: 'dominant', abund_unit: 'category' },
    { occurrence_no: 103, abund_value: '0' },
    { occurrence_no: 104, abund_unit: 'specimens' },
  );
  serve(rows);
  const staged = await runToolContract(searchOccurrencesTool, { collection_no: 332, limit: 1 });
  const handle = searchOccurrencesTool.output.parse(staged.structuredContent);
  const canvas_id = CanvasIdSchema.parse(handle.canvas_id);
  expect(handle.occurrences).toEqual([rows[0]]);
  const described = await runToolContract(dataframeDescribeTool, { canvas_id });
  expect(described.structuredContent).toMatchObject({
    tables: [
      {
        columns: expect.arrayContaining([
          { name: 'abund_value', type: 'VARCHAR', engine_type: 'VARCHAR', nullable: true },
          { name: 'abund_unit', type: 'VARCHAR', engine_type: 'VARCHAR', nullable: true },
        ]),
      },
    ],
  });
  const queried = await runToolContract(dataframeQueryTool, {
    canvas_id,
    sql: `SELECT abund_value, abund_unit FROM ${handle.table_name} WHERE occurrence_no >= 100 ORDER BY occurrence_no`,
  });
  const expected = [
    { abund_value: null, abund_unit: null },
    { abund_value: '30.30', abund_unit: '%-volume' },
    { abund_value: 'dominant', abund_unit: 'category' },
    { abund_value: '0', abund_unit: null },
    { abund_value: null, abund_unit: 'specimens' },
  ];
  expect(queried.structuredContent).toMatchObject({ rows: expected });
  const [block] = queried.content;
  expect(block?.type).toBe('text');
  if (block?.type === 'text') expect(JSON.parse(block.text)).toMatchObject({ rows: expected });
});

it('retains sparse columns and nested classification first populated after the preview', async () => {
  const rows: Occurrence[] = Array.from({ length: 500 }, (_, i) => ({
    occurrence_no: i + 1,
    formation: 'X'.repeat(1000),
  }));
  rows[499] = {
    occurrence_no: 500,
    paleolng: -68.22,
    paleolat: 64.06,
    classification: { family: 'Tyrannosauridae', genus: 'Tyrannosaurus' },
    reference_no: 149,
  };
  serve(rows);
  const staged = await runToolContract(searchOccurrencesTool, {
    base_name: 'Dinosauria',
    limit: 100,
  });
  expect(staged.isError).not.toBe(true);
  const handle = searchOccurrencesTool.output.parse(staged.structuredContent);
  expect(handle.spilled).toBe(true);
  const described = await runToolContract(dataframeDescribeTool, {
    canvas_id: CanvasIdSchema.parse(handle.canvas_id),
  });
  expect(described.structuredContent).toMatchObject({
    tables: [
      {
        columns: expect.arrayContaining([
          { name: 'max_ma', type: 'DOUBLE', engine_type: 'DOUBLE', nullable: true },
          { name: 'classification', type: 'JSON', engine_type: 'JSON', nullable: true },
        ]),
      },
    ],
  });
  expect(JSON.stringify(described.content)).toContain('DOUBLE');
  const queried = await runToolContract(dataframeQueryTool, {
    canvas_id: CanvasIdSchema.parse(handle.canvas_id),
    sql: `SELECT paleolng, paleolat, json_extract_string(classification, '$.family') AS family, reference_no FROM ${handle.table_name} WHERE occurrence_no = 500`,
  });
  expect(queried.isError).not.toBe(true);
  expect(queried.structuredContent).toMatchObject({
    rows: [{ paleolng: -68.22, paleolat: 64.06, family: 'Tyrannosauridae', reference_no: '149' }],
  });
  expect(JSON.stringify(queried.content)).toContain('Tyrannosauridae');
  const absent = await runToolContract(dataframeQueryTool, {
    canvas_id: CanvasIdSchema.parse(handle.canvas_id),
    sql: `SELECT paleolng, classification, reference_no FROM ${handle.table_name} WHERE occurrence_no = 1`,
  });
  expect(absent.structuredContent).toMatchObject({
    rows: [{ paleolng: null, classification: null, reference_no: null }],
  });
  const dropInput = dataframeDropTool.input.parse({
    canvas_id: handle.canvas_id,
    table_name: handle.table_name,
  });
  const dropped = await runToolContract(dataframeDropTool, dropInput);
  expect(dropped.structuredContent).toMatchObject({ dropped: true });
  expect(JSON.stringify(dropped.content)).toContain('Dropped table');
  const droppedAgain = await runToolContract(dataframeDropTool, dropInput);
  expect(droppedAgain.structuredContent).toMatchObject({ dropped: false });
});

it('puts declared canvas-disabled recovery on both client surfaces', async () => {
  setCanvas(undefined);
  const calls = [
    runToolContract(dataframeDescribeTool, { canvas_id: 'abc1234567' }),
    runToolContract(dataframeQueryTool, { canvas_id: 'abc1234567', sql: 'SELECT 1' }),
    runToolContract(dataframeDropTool, { canvas_id: 'abc1234567', table_name: 'occurrences' }),
  ];
  for (const result of await Promise.all(calls)) {
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'canvas_disabled',
          recovery: { hint: expect.stringContaining('CANVAS_PROVIDER_TYPE=duckdb') },
        },
      },
    });
    expect(JSON.stringify(result.content)).toContain('CANVAS_PROVIDER_TYPE=duckdb');
  }
});

it('omits unspecified ranks from inline and staged classification', async () => {
  serve([
    pbdb.normalizeOccurrence({ occurrence_no: '1', family: 'NO_FAMILY_SPECIFIED' }),
    pbdb.normalizeOccurrence({ occurrence_no: '2', family: 'Tyrannosauridae' }),
  ]);
  const result = await runToolContract(searchOccurrencesTool, {
    base_name: 'Dinosauria',
    limit: 1,
  });
  const handle = searchOccurrencesTool.output.parse(result.structuredContent);
  expect(handle.occurrences).toEqual([{ occurrence_no: 1 }]);
  expect(JSON.stringify(result.content)).not.toContain('NO_FAMILY_SPECIFIED');
  expect(
    await query(
      CanvasIdSchema.parse(handle.canvas_id),
      `SELECT occurrence_no, json_extract_string(classification, '$.family') AS family FROM ${handle.table_name} ORDER BY occurrence_no`,
    ),
  ).toMatchObject({
    rows: [
      { occurrence_no: '1', family: null },
      { occurrence_no: '2', family: 'Tyrannosauridae' },
    ],
  });
});

describe('canvas slots (#32)', () => {
  it('holds no canvas slot for complete pages, even at a cap of 1', async () => {
    await capCanvasesAt(1);
    serve(fiveRexes);

    for (let call = 0; call < 2; call++) {
      const result = await runToolContract(searchOccurrencesTool, {
        base_name: 'Tyrannosaurus',
        limit: 5,
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({ spilled: false, row_count: 5 });
    }
    expect(canvas.countForTenant(context)).toBe(0);
  });

  it('mints no canvas for a zero-match call or a failed upstream request', async () => {
    await capCanvasesAt(1);
    serve([], { recordsFound: 0 });
    const empty = await runToolContract(searchOccurrencesTool, {
      base_name: 'Tyrannosaurus',
      interval: 'Cambrian',
    });
    expect(empty.structuredContent).toMatchObject({ row_count: 0 });

    vi.spyOn(pbdb.getPbdbService(), 'searchOccurrences').mockRejectedValue(
      new McpError(JsonRpcErrorCode.ServiceUnavailable, 'PBDB is unavailable (HTTP 503).'),
    );
    const failed = await runToolContract(searchOccurrencesTool, { base_name: 'Tyrannosaurus' });
    expect(failed.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ServiceUnavailable },
    });
    expect(canvas.countForTenant(context)).toBe(0);

    // The one slot is still free: a spilling page mints exactly one canvas.
    serve(wideRows(500), { recordsFound: 4170 });
    const spilled = await runToolContract(searchOccurrencesTool, {
      base_name: 'Dinosauria',
      limit: 500,
    });
    expect(spilled.isError).toBeFalsy();
    const handle = searchOccurrencesTool.output.parse(spilled.structuredContent);
    expect(handle).toMatchObject({ spilled: true, row_count: 500 });
    expect(handle.table_name).toBe(`occurrences_${handle.canvas_id?.replace(/-/g, '_')}`);
    expect(canvas.countForTenant(context)).toBe(1);
  });

  it('leaves no canvas behind when staging fails after a fresh mint', async () => {
    await capCanvasesAt(1);
    const rows = wideRows(500);
    rows[499] = { ...rows[499], occurrence_no: null as never };
    serve(rows);

    const failed = await runToolContract(searchOccurrencesTool, {
      base_name: 'Dinosauria',
      limit: 100,
    });
    expect(failed.isError).toBe(true);
    expect(JSON.stringify(failed.structuredContent)).toContain('NOT NULL');
    expect(canvas.countForTenant(context)).toBe(0);

    serve(wideRows(500));
    const retried = await runToolContract(searchOccurrencesTool, {
      base_name: 'Dinosauria',
      limit: 100,
    });
    expect(retried.isError).toBeFalsy();
    expect(canvas.countForTenant(context)).toBe(1);
  });

  it('touches a caller-supplied canvas only when the page spills', async () => {
    const { handle: first, canvasId } = await stageSpill();

    serve(fiveRexes);
    const inline = await runToolContract(searchOccurrencesTool, {
      base_name: 'Tyrannosaurus',
      limit: 5,
      canvas_id: canvasId,
    });
    expect(inline.structuredContent).toMatchObject({ spilled: false, row_count: 5 });
    expect(inline.structuredContent).not.toHaveProperty('canvas_id');
    const untouched = await query(canvasId, `SELECT COUNT(*) AS n FROM ${first.table_name}`);
    expect(untouched).toMatchObject({ rows: [{ n: '500' }] });

    // A stale id passed with an inline page is never looked up (a lookup would fail it).
    const stale = await runToolContract(searchOccurrencesTool, {
      base_name: 'Tyrannosaurus',
      limit: 5,
      canvas_id: 'zzzzzzzzzz',
    });
    expect(stale.isError).toBeFalsy();
    expect(stale.structuredContent).toMatchObject({ spilled: false, row_count: 5 });

    serve(wideRows(300));
    const replaced = searchOccurrencesTool.output.parse(
      (
        await runToolContract(searchOccurrencesTool, {
          base_name: 'Dinosauria',
          limit: 100,
          canvas_id: canvasId,
        })
      ).structuredContent,
    );
    expect(replaced).toMatchObject({ spilled: true, canvas_id: canvasId, row_count: 300 });
    const recount = await query(canvasId, `SELECT COUNT(*) AS n FROM ${replaced.table_name}`);
    expect(recount).toMatchObject({ rows: [{ n: '300' }] });
    expect(canvas.countForTenant(context)).toBe(1);
  });

  it('preserves the committed occurrence table when replacement fails', async () => {
    const { handle, canvasId } = await stageSpill();
    const replacement = wideRows(300);
    replacement[299] = { occurrence_no: null as never };
    serve(replacement);

    const failed = await runToolContract(searchOccurrencesTool, {
      base_name: 'Dinosauria',
      limit: 100,
      canvas_id: canvasId,
    });
    expect(failed.isError).toBe(true);
    expect(JSON.stringify(failed.structuredContent)).toContain('NOT NULL');
    expect(await query(canvasId, `SELECT COUNT(*) AS n FROM ${handle.table_name}`)).toMatchObject({
      rows: [{ n: '500' }],
    });
    expect(canvas.countForTenant(context)).toBe(1);
  });

  it('leaves a held canvas untouched on later pages', async () => {
    const { handle, canvasId } = await stageSpill();
    serve(wideRows(300));
    const result = await runToolContract(searchOccurrencesTool, {
      base_name: 'Dinosauria',
      limit: 50,
      offset: 100,
      canvas_id: canvasId,
    });
    expect(result.structuredContent).toMatchObject({ spilled: false, row_count: 50 });
    expect(pbdb.getPbdbService().searchOccurrenceSet).not.toHaveBeenCalled();
    expect(await query(canvasId, `SELECT COUNT(*) AS n FROM ${handle.table_name}`)).toMatchObject({
      rows: [{ n: '500' }],
    });
  });

  it('settles a cancelled spill as cancelled, never as a degraded success', async () => {
    serve(wideRows(500));
    const controller = new AbortController();
    controller.abort();

    const result = await runToolContract(
      searchOccurrencesTool,
      { base_name: 'Dinosauria', limit: 500 },
      { context: { signal: controller.signal } },
    );

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled },
    });
    expect(canvas.countForTenant(context)).toBe(0);
  });
});

describe('dataframe_query continuation (#23)', () => {
  it('returns an empty page on both surfaces when OFFSET is past the last row', async () => {
    const { handle, canvasId } = await stageSpill();
    const result = await runToolContract(dataframeQueryTool, {
      canvas_id: canvasId,
      sql: `SELECT occurrence_no FROM ${handle.table_name} ORDER BY occurrence_no LIMIT 10 OFFSET 501`,
    });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({ rows: [], row_count: 0 });
    expect(result.content).toEqual([
      { type: 'text', text: expect.stringMatching(/"rows":\s*\[\].*"row_count":\s*0/s) },
    ]);
  });

  it('returns every wide row without a second byte cut', async () => {
    const { handle, canvasId } = await stageSpill();
    const ordered = `SELECT * FROM ${handle.table_name} ORDER BY occurrence_no`;
    const run = (sql: string) => query<{ occurrence_no: string }>(canvasId, sql);

    const first = await run(ordered);
    expect(first.row_count).toBe(500);
    expect(first.rows.map((r) => r.occurrence_no)).toEqual(
      Array.from({ length: 500 }, (_, i) => String(i + 1)),
    );
    expect(first.notice).toBeUndefined();
  });

  it('preserves an explicit SQL LIMIT and OFFSET without byte cutting', async () => {
    const { handle, canvasId } = await stageSpill();
    const ordered = `SELECT * FROM ${handle.table_name} ORDER BY occurrence_no`;
    const run = (sql: string) => query<{ occurrence_no: string }>(canvasId, sql);

    const first = await run(`${ordered} LIMIT 300 OFFSET 50`);
    expect(first.rows.map((r) => r.occurrence_no)).toEqual(
      Array.from({ length: 300 }, (_, i) => String(51 + i)),
    );
    expect(first.notice).toBeUndefined();
  });
});

describe('SQL over staged occurrence data', () => {
  it.each(['SHOW', 'DESCRIBE'])('lists columns for %s on a staged table', async (statement) => {
    const { handle, canvasId } = await stageSpill(5, 1);
    const result = await runToolContract(dataframeQueryTool, {
      canvas_id: canvasId,
      sql: `${statement} ${handle.table_name}`,
    });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      rows: expect.arrayContaining([
        expect.objectContaining({ column_name: 'occurrence_no', column_type: 'BIGINT' }),
      ]),
    });
    expect(result.content).toEqual([
      {
        type: 'text',
        text: expect.stringMatching(/"column_name":\s*"occurrence_no".*"column_type":\s*"BIGINT"/s),
      },
    ]);
  });

  it.each([
    ['range(1, 4)', 'range'],
    ['generate_series(1, 3)', 'generate_series'],
  ])('joins staged occurrences with %s', async (series, column) => {
    const { handle, canvasId } = await stageSpill(5, 1);
    const result = await runToolContract(dataframeQueryTool, {
      canvas_id: canvasId,
      sql: `SELECT CAST(s.${column} AS INTEGER) AS duckdb_columns FROM ${series} s JOIN ${handle.table_name} o ON CAST(o.occurrence_no AS INTEGER) = s.${column} ORDER BY s.${column}`,
    });

    const expected = {
      rows: [{ duckdb_columns: 1 }, { duckdb_columns: 2 }, { duckdb_columns: 3 }],
      row_count: 3,
    };
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual(expected);
    const [block] = result.content ?? [];
    expect(block?.type).toBe('text');
    if (block?.type === 'text') expect(JSON.parse(block.text)).toEqual(expected);
  });

  it.each(['SHOW', 'DESCRIBE', 'SUMMARIZE'])(
    'reports a missing table for %s',
    async (statement) => {
      const { canvasId } = await stageSpill(5, 1);
      const result = await runToolContract(dataframeQueryTool, {
        canvas_id: canvasId,
        sql: `${statement} missing_occurrences`,
      });

      const hint =
        'Re-run the tool that produced this table to stage it again, or check the name against the one that tool returned.';
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.NotFound,
          data: {
            reason: 'missing_table',
            tableName: 'missing_occurrences',
            recovery: { hint },
          },
        },
      });
      expect(result.content).toEqual([
        {
          type: 'text',
          text: expect.stringMatching(/missing_occurrences.*Recovery:.*missing_table/s),
        },
      ]);
      expect(result.content?.[0]).toMatchObject({ text: expect.stringContaining(hint) });
    },
  );
});

describe('canvas cap recovery (#35)', () => {
  const CAP_RECOVERY =
    'Pass a canvas_id you already hold, choosing a distinct table_name to keep prior results, or narrow the matching set until it fits in the requested page.';

  it('names only levers that work here when a spilling page meets the canvas cap', async () => {
    await capCanvasesAt(1);
    const { canvasId } = await stageSpill();
    expect(canvas.countForTenant(context)).toBe(1);

    serve(wideRows(500));
    const refused = await runToolContract(searchOccurrencesTool, {
      base_name: 'Dinosauria',
      limit: 100,
    });
    expect(refused.isError).toBe(true);
    expect(refused.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.RateLimited,
        message:
          'No canvas slot is free to stage the matching occurrences: the active canvas cap is reached.',
        data: {
          reason: 'canvas_capacity_exhausted',
          retryable: true,
          recovery: { hint: CAP_RECOVERY },
        },
      },
    });
    const text = (refused.content as { text: string }[]).map((c) => c.text).join('\n');
    expect(text).toContain(`Recovery: ${CAP_RECOVERY}`);
    expect(text).toContain('reason canvas_capacity_exhausted');
    const wire = JSON.stringify(refused);
    expect(wire).not.toContain('canvas-drop tool');
    expect(wire).not.toContain('dataframe_drop');
    expect(canvas.countForTenant(context)).toBe(1);

    // Lever 1: the held canvas_id restages onto that canvas — no new slot.
    serve(wideRows(500));
    const restaged = await runToolContract(searchOccurrencesTool, {
      base_name: 'Dinosauria',
      limit: 100,
      canvas_id: canvasId,
    });
    expect(restaged.isError).toBeFalsy();
    expect(restaged.structuredContent).toMatchObject({
      spilled: true,
      canvas_id: canvasId,
      row_count: 500,
    });

    const smallerPage = await runToolContract(searchOccurrencesTool, {
      base_name: 'Dinosauria',
      limit: 1,
    });
    expect(smallerPage.structuredContent).toMatchObject({
      error: { data: { reason: 'canvas_capacity_exhausted' } },
    });

    // A narrowed set that fits the page stages nothing.
    serve(fiveRexes);
    const inline = await runToolContract(searchOccurrencesTool, {
      base_name: 'Tyrannosaurus',
      limit: 5,
    });
    expect(inline.isError).toBeFalsy();
    expect(inline.structuredContent).toMatchObject({ spilled: false, row_count: 5 });
    expect(canvas.countForTenant(context)).toBe(1);
  });

  it('declares the reason on the tool contract under the framework code', () => {
    const entry = searchOccurrencesTool.errors?.find(
      (e) => e.reason === 'canvas_capacity_exhausted',
    );
    expect(entry).toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      retryable: true,
      recovery: CAP_RECOVERY,
    });
    expect(entry).not.toHaveProperty('thrownBy');
  });
});

it('reports a missing canvas on drop as nothing to drop, not a re-stage', async () => {
  const result = await runToolContract(dataframeDropTool, {
    canvas_id: CanvasIdSchema.parse('abcdefghij'),
    table_name: 'occurrences_abcdefghij',
  });
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.NotFound,
      data: {
        reason: 'canvas_not_found',
        recovery: {
          hint: 'There is nothing left to drop for this ID. Check that you copied the canvas_id exactly. The canvas may have expired or been reclaimed.',
        },
      },
    },
  });
  expect(JSON.stringify(result.content)).toContain('nothing left to drop');
  expect(JSON.stringify(result.content)).toContain('expired or been reclaimed');
  expect(JSON.stringify(result)).not.toContain('Re-run the tool');
  const entry = dataframeDropTool.errors?.find((e) => e.reason === 'canvas_not_found');
  expect(entry).toMatchObject({ code: JsonRpcErrorCode.NotFound });
  expect(entry).not.toHaveProperty('thrownBy');
});
