// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { FixError, type FixStats, fixValue } from "./fix.js";
import {
  type Layout,
  ndjsonLayout,
  piecesOf,
  sequenceLayout,
} from "./reader/delimited.js";
import { parseSlice } from "./reader/parseSlice.js";
import type { Rule, RuleContext } from "./types.js";

const DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** The text of some bytes. Only white space and records already parsed are decoded, so it does not fail on valid input. */
function textOf(bytes: Uint8Array): string {
  return DECODER.decode(bytes);
}

/**
 * Streams a fixed copy of a line-based input as text, one record at a time.
 * Everything that is not a record that changed is copied as it was: blank
 * lines, line ends, indentation, a byte order mark and records that needed
 * nothing, so a file with nothing to repair comes out byte for byte the same.
 * A record that changed is written compactly, in the place of its old text,
 * with the white space around it kept. Throws `FixError` when a record is not
 * JSON or the text starts wrongly; the caller should discard what it wrote.
 */
async function* fixRecords(
  layout: Layout,
  chunks: AsyncIterable<Uint8Array>,
  context: RuleContext,
  rules: readonly Rule[],
  stats: FixStats,
): AsyncGenerator<string> {
  const delimiter = String.fromCharCode(layout.delimiter);
  let first = true;
  for await (const record of piecesOf(chunks, layout)) {
    if (!first) {
      yield delimiter;
    }
    first = false;
    if (record.bytes.length === 0) {
      yield textOf(record.raw);
      continue;
    }
    const misplaced = record.beforeFirstDelimiter
      ? layout.misplacedStart(record.line)
      : undefined;
    if (misplaced !== undefined) {
      throw new FixError(misplaced);
    }
    const parsed = parseSlice(record.bytes, layout.describe(record.line));
    if (!parsed.ok) {
      throw new FixError(parsed.message);
    }
    const text = textOf(record.bytes);
    const fixed = fixValue(parsed.value, text, context, rules, stats);
    yield fixed === text
      ? textOf(record.raw)
      : `${textOf(record.raw.subarray(0, record.textStart))}${fixed}${textOf(record.raw.subarray(record.textEnd))}`;
  }
}

/** Streams a fixed copy of newline-delimited GeoJSON (see `fixRecords`). */
export function fixNdjson(
  chunks: AsyncIterable<Uint8Array>,
  context: RuleContext,
  rules: readonly Rule[],
  stats: FixStats,
): AsyncGenerator<string> {
  return fixRecords(ndjsonLayout, chunks, context, rules, stats);
}

/** Streams a fixed copy of a GeoJSON text sequence (see `fixRecords`). */
export function fixSequence(
  chunks: AsyncIterable<Uint8Array>,
  context: RuleContext,
  rules: readonly Rule[],
  stats: FixStats,
): AsyncGenerator<string> {
  return fixRecords(sequenceLayout, chunks, context, rules, stats);
}
