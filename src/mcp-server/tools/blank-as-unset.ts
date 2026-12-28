/**
 * @fileoverview Shared input wrapper that reads a blank optional string as unset.
 *
 * Form-based MCP clients submit every optional field, sending `""` for the ones
 * left empty. Framework repair runs only when validation fails. A free-text
 * field accepts a blank, which would count as a supplied filter or conflict
 * with another selector. Wrapping the field maps a blank or
 * whitespace-only string to `undefined` before the inner schema runs, so the
 * handler's `!= null` guards see it as omitted and a `.default()` inside the
 * wrapper still applies.
 *
 * The advertised `inputSchema` is unchanged — `toJSONSchema` emits only the inner
 * schema for a preprocess pipe — so the blank stays a tolerated form-client
 * artifact, never documented input. Put `.describe()` on the wrapper, not the
 * inner schema.
 * @module mcp-server/tools/blank-as-unset
 */

import { z } from '@cyanheads/mcp-ts-core';

/** Trim scalar PBDB filters before validation, treating a blank as omitted. */
export const blankAsUnset = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (typeof value === 'string' ? value.trim() || undefined : value), schema);

/** Preserve nonblank handles for validation without trimming them in the wrapper. */
export const blankAsUnsetOpaque = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    schema,
  );
