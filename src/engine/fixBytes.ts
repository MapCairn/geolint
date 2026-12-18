// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { type FixStats, fixGeoJson } from "./fix.js";
import { fixNdjson, fixSequence } from "./fixDelimited.js";
import { activeRules, LintUsageError } from "./lint.js";
import { geoJsonReader } from "./reader/geojson.js";
import { rules as allRules } from "./rules/index.js";
import type { Reader, Rule, RuleContext } from "./types.js";

/** What to fix with. Every member is optional. */
export interface FixOptions {
  /** Rule ids whose fixes are left out. */
  readonly ignore?: readonly string[];
  /** The rules whose fixes may run. Defaults to every rule. */
  readonly rules?: readonly Rule[];
  /**
   * How the input is laid out: `geoJsonReader` (the default), `ndjsonReader`
   * or `geoJsonSequenceReader`, as for `lintBytes`.
   */
  readonly reader?: Reader;
}

/** A fix under way: the fixed text, and what the fix did. */
export interface FixRun {
  /**
   * The fixed text, in pieces. It is produced as it is read, and throws
   * `FixError`, before or part-way through, when the input cannot be fixed (it
   * is not valid JSON, or its root is not an object); the caller should then
   * discard what it wrote.
   */
  readonly text: AsyncIterable<string>;
  /** What the fix has done so far: final once `text` has been read to its end. */
  readonly stats: Readonly<FixStats>;
}

/** The fixer for each format a reader can name. */
type Fixer = (
  chunks: AsyncIterable<Uint8Array>,
  context: RuleContext,
  rules: readonly Rule[],
  stats: FixStats,
) => AsyncIterable<string>;

const FIXERS: ReadonlyMap<string, Fixer> = new Map([
  ["geojson", fixGeoJson],
  ["ndjson", fixNdjson],
  ["geojson-seq", fixSequence],
]);

/**
 * Streams a fixed copy of an input, applying the fix of every active rule. A
 * GeoJSON FeatureCollection is written feature by feature, so memory follows
 * the largest feature, and a line-based input record by record; a feature that
 * needed nothing keeps its original text. Throws `LintUsageError` straight
 * away for a rule id that does not exist or a reader whose format has no fix.
 */
export function fixBytes(
  chunks: AsyncIterable<Uint8Array>,
  options: FixOptions = {},
): FixRun {
  const ignore = options.ignore ?? [];
  const rules = activeRules(options.rules ?? allRules, ignore);
  const { format } = options.reader ?? geoJsonReader;
  const fixer = FIXERS.get(format);
  if (fixer === undefined) {
    throw new LintUsageError(`No fix for the input format ${format}.`);
  }
  const context: RuleContext = {
    regions: [],
    countries: undefined,
    ignored: ignore,
  };
  const stats: FixStats = { features: 0, changed: 0 };
  return {
    text: fixer(chunks, context, rules, stats),
    stats,
  };
}
