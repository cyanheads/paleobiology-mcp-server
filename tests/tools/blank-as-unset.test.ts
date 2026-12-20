/**
 * @fileoverview Tests for the shared blankAsUnset input wrapper — the one table of
 * cases for the mechanism (blank, whitespace-only, padded, absent, wrong-type
 * values; a defaulted enum), proof that the wrapper leaves the emitted JSON
 * Schema byte-identical at its own seam, and the tools/list regression: all
 * wrapped fields preserve their declared shapes and current descriptions.
 * Per-tool tests prove only the wiring.
 * @module tests/tools/blank-as-unset
 */

import { z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { describe, expect, it } from 'vitest';
import { blankAsUnset, blankAsUnsetOpaque } from '@/mcp-server/tools/blank-as-unset.js';
import { getDiversityTool } from '@/mcp-server/tools/definitions/get-diversity.tool.js';
import { getTaxonTool } from '@/mcp-server/tools/definitions/get-taxon.tool.js';
import { listIntervalsTool } from '@/mcp-server/tools/definitions/list-intervals.tool.js';
import { searchCollectionsTool } from '@/mcp-server/tools/definitions/search-collections.tool.js';
import { searchOccurrencesTool } from '@/mcp-server/tools/definitions/search-occurrences.tool.js';

/** The JSON Schema a client reads — the same `~standard` path `tools/list` advertises. */
function advertised(schema: z.ZodType, io: 'input' | 'output' = 'input'): unknown {
  return schema['~standard'].jsonSchema[io]({ target: 'draft-2020-12' });
}

describe('blankAsUnset', () => {
  const optionalString = blankAsUnset(z.string().optional());

  it.each([
    ['an empty string', '', undefined],
    ['spaces', '   ', undefined],
    ['tabs and newlines', '\t\n ', undefined],
    ['an absent value', undefined, undefined],
    ['a real value', 'Dinosauria', 'Dinosauria'],
    ['a padded real value', '  Hell Creek ', 'Hell Creek'],
    [
      'a list with operators and interior spaces',
      '\t!Hell  Creek,^Lance%  ',
      '!Hell  Creek,^Lance%',
    ],
  ])('reads %s as %s', (_label, value, expected) => {
    expect(optionalString.parse(value)).toBe(expected);
  });

  it('leaves a null and a non-string to the inner schema', () => {
    expect(optionalString.safeParse(null).success).toBe(false);
    expect(optionalString.safeParse(42).success).toBe(false);
  });

  it('lets a .default() inside the wrapper fill a blank', () => {
    const count = blankAsUnset(z.enum(['genera', 'species']).default('genera'));
    expect(count.parse('')).toBe('genera');
    expect(count.parse('  ')).toBe('genera');
    expect(count.parse(undefined)).toBe('genera');
    expect(count.parse('species')).toBe('species');
    expect(count.parse(' species\n')).toBe('species');
    expect(count.safeParse('bogus').success).toBe(false);
  });

  it('still validates a real value against the inner pattern', () => {
    const canvasId = blankAsUnsetOpaque(CanvasIdSchema.optional());
    expect(canvasId.parse('')).toBeUndefined();
    expect(canvasId.parse('abcde_1234')).toBe('abcde_1234');
    expect(canvasId.safeParse('not a canvas id').success).toBe(false);
  });

  it.each([
    ['an optional string', () => z.string().optional()],
    ['an optional enum', () => z.enum(['marine', 'terrestrial']).optional()],
    ['a defaulted enum', () => z.enum(['genera', 'species']).default('genera')],
    ['an optional patterned string', () => CanvasIdSchema.optional()],
  ])('emits the same JSON Schema as the bare field for %s', (_label, inner) => {
    const bare = z.object({ f: inner().describe('A field.') }).strict();
    const wrapped = z.object({ f: blankAsUnset(inner()).describe('A field.') }).strict();
    expect(advertised(wrapped)).toStrictEqual(advertised(bare));
    expect(advertised(wrapped, 'output')).toStrictEqual(advertised(bare, 'output'));
  });
});

const interval = {
  description:
    'Named geologic interval, e.g. "Maastrichtian". A comma list or hyphenated range spans the oldest through youngest named intervals. Unicode dashes also work between bundled international names, e.g. "Givetian–Famennian". Takes precedence over max_ma and min_ma.',
  type: 'string',
};
const formation = {
  description:
    'Stored formation name, e.g. "Hell Creek". Trims surrounding whitespace and preserves comma lists, SQL wildcards and suffixes such as Formation, Group or Member. Include a suffix only when part of the stored name.',
  type: 'string',
};

/** No domain tool marks any field required. */
const EXPECTED_WRAPPED_FIELDS: Record<string, Record<string, unknown>> = {
  paleobiology_search_occurrences: {
    base_name: {
      description:
        'Clade-inclusive taxon filter — this taxon and all descendants, e.g. "Dinosauria". PBDB can combine homonyms. Qualify the name (e.g. "Plantae:Ficus") or use base_id for one clade. Supply at most one of base_name, base_id, taxon_name, and match_name.',
      type: 'string',
    },
    taxon_name: {
      description:
        'Taxonomic name filter including synonyms, without expanding to descendants. Accepts comma-separated names and wildcards. PBDB can combine homonyms. Qualify the name to narrow the match, e.g. "Plantae:Ficus". Supply at most one of base_name, base_id, taxon_name, and match_name.',
      type: 'string',
    },
    match_name: {
      description:
        'Match recorded names by spelling without expanding synonyms. PBDB matches every name satisfying the comma-separated patterns, which can include % and _ wildcards. Supply at most one of base_name, base_id, taxon_name, and match_name.',
      type: 'string',
    },
    lithology: {
      description:
        'Recorded source rock type or lithology, e.g. "mudstone". PBDB accepts comma lists, a leading ! to exclude the list, or ^ to subtract subsequent values (e.g. "carbonate,^bafflestone").',
      type: 'string',
    },
    interval,
    formation,
    canvas_id: {
      description:
        'Reuse a canvas from a prior call. Staging a first page atomically replaces only the target table with a bounded matching set, without appending. Later offsets and complete pages leave the canvas untouched. Supply an explicit limit below the match count to stage sooner. Omit the id to start fresh.',
      type: 'string',
      pattern: '^[A-Za-z0-9_-]{10}$',
    },
    table_name: {
      description:
        'SQL table name for staged occurrences. Use letters, digits and underscores, starting with a letter or underscore, up to 63 characters. Avoid reserved words. Defaults to occurrences_<canvas_id> with hyphens replaced by underscores. Reusing a name replaces only that table, ignoring case.',
      type: 'string',
      pattern: '^[A-Za-z_][A-Za-z0-9_]{0,62}$',
    },
    environment: {
      description:
        'Depositional environment: "marine", "terrestrial", or "freshwater" (lacustrine + fluvial). Omit for all.',
      type: 'string',
      enum: ['marine', 'terrestrial', 'freshwater'],
    },
  },
  paleobiology_search_collections: {
    base_name: {
      description:
        'Clade-inclusive taxon filter — localities yielding this taxon or its descendants, e.g. "Dinosauria". PBDB can combine homonyms. Qualify the name (e.g. "Plantae:Ficus") or use base_id for one clade. Supply this or base_id, never both.',
      type: 'string',
    },
    interval,
    formation,
    lithology: {
      description: 'Lithology (rock type) to filter by, e.g. "sandstone".',
      type: 'string',
    },
    environment: {
      description:
        'Depositional environment: "marine", "terrestrial", or "freshwater" (lacustrine + fluvial). Omit for all.',
      type: 'string',
      enum: ['marine', 'terrestrial', 'freshwater'],
    },
  },
  paleobiology_get_diversity: {
    base_name: {
      description:
        'Clade-inclusive taxon to count, e.g. "Dinosauria" or "Ammonoidea" — this taxon and all descendants. PBDB can combine homonyms. Qualify the name (e.g. "Plantae:Ficus") or use base_id for one clade. Supply this or base_id (exactly one is required, never both).',
      type: 'string',
    },
    interval,
    formation,
    lithology: {
      description:
        'Recorded source rock type or lithology, e.g. "mudstone". PBDB accepts comma lists, a leading ! to exclude the list, or ^ to subtract subsequent values (e.g. "carbonate,^bafflestone").',
      type: 'string',
    },
    count: {
      default: 'genera',
      description: 'What to count per bin: "genera" (default), "species", or "families".',
      type: 'string',
      enum: ['genera', 'species', 'families'],
    },
    resolution: {
      default: 'period',
      description:
        'Bin resolution: "period" (default, coarse), "epoch", or "age" (finest). PBDB omits partial bins. Choose a resolution that fits inside the requested span.',
      type: 'string',
      enum: ['period', 'epoch', 'age'],
    },
  },
  paleobiology_get_taxon: {
    name: {
      description:
        'Taxon name to resolve, e.g. "Tyrannosaurus". Unqualified literal names also check for homonyms. Qualify a name to narrow the match, e.g. "Plantae:Ficus". Provide this or taxon_no.',
      type: 'string',
    },
  },
  paleobiology_list_intervals: {
    name: {
      description:
        'Case-insensitive substring of the interval name, e.g. "cretaceous" or "Jurassic". A name the bundled international scale does not carry is matched exactly against PBDB\'s other time scales.',
      type: 'string',
    },
    level: {
      description:
        'Restrict to one rank of the international scale: eon, era, period, epoch, or age (finest). Browsing is bounded to that scale, so the sub-stage and regional ranks are not selectable here.',
      type: 'string',
      enum: ['eon', 'era', 'period', 'epoch', 'age'],
    },
  },
};

describe('tools/list input schemas of the wrapped fields', () => {
  it('leaves nonblank canvas identifiers intact for validation', () => {
    const schema = searchOccurrencesTool.input;
    const filter = { base_name: 'Dinosauria' };
    expect(schema.parse({ ...filter, canvas_id: '  ', table_name: '\t' })).toMatchObject({
      canvas_id: undefined,
      table_name: undefined,
    });
    expect(schema.safeParse({ ...filter, canvas_id: ' abcde_1234 ' }).success).toBe(false);
    expect(schema.safeParse({ ...filter, table_name: ' theropods ' }).success).toBe(false);
  });

  it.each([searchOccurrencesTool, searchCollectionsTool, getDiversityTool])(
    '$name advertises the same selection choices and treats blank strings as omitted',
    (tool) => {
      expect(advertised(tool.input)).toMatchObject({
        properties: {
          timerule: { type: 'string', enum: ['contain', 'major', 'overlap'] },
          id_quality: { type: 'string', enum: ['certain', 'genus_certain', 'uncertain', 'new'] },
          preservation: {
            type: 'array',
            minItems: 1,
            items: { enum: ['regular', 'form', 'ichno'] },
          },
        },
      });
      const input = tool.input.parse({ timerule: ' ', id_quality: '' });
      expect(input.timerule).toBeUndefined();
      expect(input.id_quality).toBeUndefined();
    },
  );

  it.each([
    searchOccurrencesTool,
    searchCollectionsTool,
    getDiversityTool,
    getTaxonTool,
    listIntervalsTool,
  ])('$name advertises the declared wrapped fields', (def) => {
    const emitted = advertised(def.input) as {
      properties: Record<string, unknown>;
      required?: string[];
    };
    const fields = EXPECTED_WRAPPED_FIELDS[def.name];
    expect(fields).toBeDefined();
    for (const [field, schema] of Object.entries(fields ?? {})) {
      expect(emitted.properties[field], field).toStrictEqual(schema);
    }
    expect(emitted.required).toBeUndefined();
  });
});
