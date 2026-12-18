// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { GEOMETRY_TYPES } from "./geometry/geometryTypes.js";
import { objectMembers, splitJson } from "./reader/jsonSplitter.js";
import type { Finding, Rule, RuleContext, Severity } from "./types.js";

/** How many times the fixes are applied to one feature before giving up on it settling. */
export const MAX_FIX_PASSES = 8;

/** Thrown when an input cannot be fixed, such as invalid JSON. Nothing is written for it. */
export class FixError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FixError";
  }
}

/** What a fix run did. */
export interface FixStats {
  /** Features read. */
  features: number;
  /** Features whose content changed. */
  changed: number;
}

/** A rule that has a fix, with that fix. */
interface Fixer {
  readonly rule: Rule;
  readonly fix: NonNullable<Rule["fix"]>;
}

/** Where a fix with no declared order runs: after every fix that has one. */
const UNORDERED = Number.POSITIVE_INFINITY;

/**
 * The fixes of the active rules, in the order the rules declare. One fix can
 * create work for another (rounding can make two positions equal, closing a
 * ring gives it a winding), so each rule says where its fix runs (`fixOrder`).
 */
function fixersOf(rules: readonly Rule[]): readonly Fixer[] {
  return rules
    .flatMap((rule) => (rule.fix ? [{ rule, fix: rule.fix }] : []))
    .sort(
      (a, b) => (a.rule.fixOrder ?? UNORDERED) - (b.rule.fixOrder ?? UNORDERED),
    );
}

/** Applies `step` until it changes nothing, at most `MAX_FIX_PASSES` times. */
function untilSettled(
  value: unknown,
  step: (current: unknown) => unknown,
): unknown {
  let current = value;
  for (let pass = 0; pass < MAX_FIX_PASSES; pass++) {
    const next = step(current);
    if (next === current) {
      break;
    }
    current = next;
  }
  return current;
}

/** One pass of the given fixes, in order. */
function applyOnce(
  value: unknown,
  context: RuleContext,
  fixers: readonly Fixer[],
): unknown {
  return fixers.reduce((current, { fix }) => fix(current, context), value);
}

/**
 * What the rules without a degrading fix find in a feature: the errors and the
 * warnings, each counting the findings a cap left out of the report, and
 * whether a rule found more than it could count.
 */
interface Problems {
  readonly error: number;
  readonly warning: number;
  /** Whether a finding says its rule stopped before it had counted everything (`data.truncated`). */
  readonly uncounted: boolean;
}

/** How many findings there are of each severity. */
type SeverityCounts = Readonly<Record<Severity, number>>;

/**
 * The findings, by severity, that one finding stands for: the ones a cap left
 * out when it is the finding the cap adds for them, and otherwise itself.
 */
function countsOf(finding: Finding): SeverityCounts {
  const left = finding.data?.suppressedBySeverity as SeverityCounts | undefined;
  return left ?? { error: 0, warning: 0, info: 0, [finding.severity]: 1 };
}

function problemsOf(
  value: unknown,
  context: RuleContext,
  rules: readonly Rule[],
): Problems {
  const problems = { error: 0, warning: 0, uncounted: false };
  for (const rule of rules) {
    if (rule.fixMayDegrade) {
      continue;
    }
    for (const finding of rule.check(value, context)) {
      problems.uncounted ||= finding.data?.truncated === true;
      const counts = countsOf(finding);
      problems.error += counts.error;
      problems.warning += counts.warning;
    }
  }
  return problems;
}

/**
 * Whether `after` is worse than `before`: more errors, more warnings, or a
 * rule that could not count what it found in `after`, so that nothing shows it
 * is no worse.
 */
function isWorse(after: Problems, before: Problems): boolean {
  return (
    after.uncounted ||
    after.error > before.error ||
    after.warning > before.warning
  );
}

/**
 * One round of repair: every active fix in order, until a pass changes
 * nothing. Rounding to seven decimals can break a feature that small (a new
 * self-intersection, or a ring collapsed onto repeated vertices), so when a
 * fix that may degrade data leaves more errors or more warnings than the other
 * fixes do alone (counting those a cap leaves out of the report), or leaves a
 * rule unable to count what it found, the feature is repaired without it.
 */
function repairOnce(
  value: unknown,
  context: RuleContext,
  rules: readonly Rule[],
  fixers: readonly Fixer[],
): unknown {
  const settle = (among: readonly Fixer[]): unknown =>
    untilSettled(value, (current) => applyOnce(current, context, among));
  const all = settle(fixers);
  if (all === value) {
    return all;
  }
  const safe = fixers.filter(({ rule }) => !rule.fixMayDegrade);
  if (safe.length === fixers.length) {
    return all;
  }
  const others = settle(safe);
  return isWorse(
    problemsOf(all, context, rules),
    problemsOf(others, context, rules),
  )
    ? others
    : all;
}

/**
 * Applies the fix of every active rule that has one, in the order the rules
 * declare (`Rule.fixOrder`), until a whole pass changes nothing (at most
 * `MAX_FIX_PASSES` times). Returns the same object when nothing needed fixing.
 * A rule that is not in `rules` (because it was ignored) is not applied. A fix
 * that may degrade data is held back when it would leave a feature worse (see
 * `repairOnce`); the repair then runs again on what is left, so that fixing a
 * fixed feature changes nothing.
 */
export function fixFeature(
  value: unknown,
  context: RuleContext,
  rules: readonly Rule[],
): unknown {
  const fixers = fixersOf(rules);
  const round = (current: unknown): unknown =>
    repairOnce(current, context, rules, fixers);
  return fixers.some(({ rule }) => rule.fixMayDegrade)
    ? untilSettled(value, round)
    : round(value);
}

const FEATURES_KEY = "features";
const GEOMETRY_KEY = "geometry";

const DECODER = new TextDecoder("utf-8", { fatal: true });
const ENCODER = new TextEncoder();
/** Line breaks, which JSON allows only as white space between tokens, never inside a string. */
const LINE_BREAKS = /[\n\r]/g;

function decode(bytes: Uint8Array): string {
  try {
    return DECODER.decode(bytes);
  } catch {
    throw new FixError("The input is not valid UTF-8.");
  }
}

function parse(text: string, offset: number): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new FixError(
      `Invalid JSON at byte ${offset}: ${(error as SyntaxError).message}`,
    );
  }
}

const NOT_AN_OBJECT =
  "The document root is not a JSON object, so there is nothing to fix.";

/** Whether a repair changed nothing in a feature but the value of its `geometry` member. */
function onlyGeometryChanged(
  value: Readonly<Record<string, unknown>>,
  fixed: Readonly<Record<string, unknown>>,
): boolean {
  const keys = Object.keys(value);
  return (
    keys.length === Object.keys(fixed).length &&
    keys.every((key) => key === GEOMETRY_KEY || value[key] === fixed[key])
  );
}

/**
 * The text of a feature that a repair changed. When only its geometry changed,
 * every other member keeps the text of its value, so a number past 2^53, a
 * number too large for a double and a repeated key come through as written,
 * and only the last `geometry` member (the one `JSON.parse` read) is written
 * again. Member names are written again, compactly, and line breaks inside the
 * kept values are dropped, so the feature is one line, as a line-based file
 * needs. Otherwise the whole feature is written compactly.
 */
function repairedText(value: unknown, fixed: unknown, text: string): string {
  const before = value as Readonly<Record<string, unknown>>;
  const after = fixed as Readonly<Record<string, unknown>>;
  if (!onlyGeometryChanged(before, after)) {
    return JSON.stringify(fixed);
  }
  const members = objectMembers(ENCODER.encode(text));
  const replaced = members.map(({ key }) => key).lastIndexOf(GEOMETRY_KEY);
  const pieces = members.map(
    ({ key, bytes }, index) =>
      `${JSON.stringify(key)}:${index === replaced ? JSON.stringify(after[GEOMETRY_KEY]) : decode(bytes).replace(LINE_BREAKS, "")}`,
  );
  return `{${pieces.join(",")}}`;
}

/** Fixes a root that has no `features` array: a Feature, or a bare geometry that is wrapped to be fixed. */
function fixRoot(
  members: readonly { key: string; text: string }[],
  context: RuleContext,
  rules: readonly Rule[],
  stats: FixStats,
): string {
  const text = `{${members.map(({ key, text: value }) => `${JSON.stringify(key)}:${value}`).join(",")}}`;
  return fixValue(parse(text, 0), text, context, rules, stats);
}

/**
 * Fixes one parsed value that stands for a feature: a Feature, or a bare
 * geometry that is wrapped to be fixed and unwrapped again. Any other value is
 * counted and left as it is. Gives `text` itself (the value's own text) when
 * nothing changed, and otherwise the repaired text (see `repairedText`).
 */
export function fixValue(
  root: unknown,
  text: string,
  context: RuleContext,
  rules: readonly Rule[],
  stats: FixStats,
): string {
  stats.features += 1;
  if (typeof root !== "object" || root === null || Array.isArray(root)) {
    return text;
  }
  const { type } = root as { type?: unknown };
  const isGeometry = typeof type === "string" && GEOMETRY_TYPES.has(type);
  if (type !== "Feature" && !isGeometry) {
    return text;
  }
  const subject = isGeometry
    ? { type: "Feature", properties: null, geometry: root }
    : root;
  const fixed = fixFeature(subject, context, rules);
  if (fixed === subject) {
    return text;
  }
  stats.changed += 1;
  return isGeometry
    ? JSON.stringify((fixed as { geometry: unknown }).geometry)
    : repairedText(subject, fixed, text);
}

/** Builds the fixed text of a document piece by piece, as the splitter reports it. */
class FixWriter {
  private readonly pending: { key: string; text: string }[] = [];
  /** The pending member that a repeated `features` array is being copied into, before the document has started. */
  private copyTarget: { text: string } | undefined;
  private started = false;
  private inArray = false;
  /** Whether a repeated `features` array is being copied unchanged. */
  private copying = false;
  private featuresSeen = false;
  private first = true;

  constructor(
    private readonly context: RuleContext,
    private readonly rules: readonly Rule[],
    private readonly stats: FixStats,
  ) {}

  /** Text that closes the streamed array, if one is open. */
  private closeArray(): string {
    if (this.copying) {
      this.copying = false;
      const closing = this.append("]");
      this.copyTarget = undefined;
      return closing;
    }
    if (!this.inArray) {
      return "";
    }
    this.inArray = false;
    return "]";
  }

  /**
   * Text for the part of a repeated `features` array that is being copied. Once
   * the document has started it is written as it comes; before that, the first
   * `features` member was not an array, and the copy waits with the pending members.
   */
  private append(text: string): string {
    if (!this.copyTarget) {
      return text;
    }
    this.copyTarget.text += text;
    return "";
  }

  /** The comma that goes before the next element of the array being written: none for the first. */
  private elementSeparator(): string {
    const separator = this.first ? "" : ",";
    this.first = false;
    return separator;
  }

  element(bytes: Uint8Array, offset: number): string {
    const text = decode(bytes);
    const value = parse(text, offset);
    if (this.copying) {
      return this.copyElement(text);
    }
    const fixed = fixFeature(value, this.context, this.rules);
    this.stats.features += 1;
    if (fixed !== value) {
      this.stats.changed += 1;
    }
    const piece = fixed === value ? text : repairedText(value, fixed, text);
    return `${this.elementSeparator()}${piece}`;
  }

  /** An element of a repeated `features` array: kept as written, and not counted or fixed. */
  private copyElement(text: string): string {
    return this.append(`${this.elementSeparator()}${text}`);
  }

  /**
   * A member of the root object other than the streamed array. Its text is
   * copied as written, but parsed first, so a value that is not valid JSON
   * (`tru`, `NaN`, `01`) stops the fix rather than reaching the copy.
   */
  member(key: string, bytes: Uint8Array, offset: number): string {
    const closing = this.closeArray();
    this.featuresSeen ||= key === FEATURES_KEY;
    const entry = { key, text: decode(bytes) };
    parse(entry.text, offset);
    if (!this.started) {
      this.pending.push(entry);
      return closing;
    }
    return `${closing},${JSON.stringify(entry.key)}:${entry.text}`;
  }

  /** The start of the streamed `features` array: the root's opening and the members seen so far. */
  arrayStart(): string {
    if (this.featuresSeen) {
      return this.repeatedArrayStart();
    }
    this.featuresSeen = true;
    const head = this.pending
      .map(({ key, text }) => `${JSON.stringify(key)}:${text},`)
      .join("");
    this.started = true;
    this.inArray = true;
    this.first = true;
    return `{${head}"features":[`;
  }

  /**
   * The start of a `features` array after the first `features` member. The
   * linter checks only the first, so this one is copied unchanged and none of
   * its features are fixed; nothing is dropped from the output.
   */
  private repeatedArrayStart(): string {
    const closing = this.closeArray();
    this.copying = true;
    this.first = true;
    if (this.started) {
      return `${closing},"${FEATURES_KEY}":[`;
    }
    const entry = { key: FEATURES_KEY, text: "[" };
    this.pending.push(entry);
    this.copyTarget = entry;
    return closing;
  }

  /** The end of the document. */
  end(): string {
    const closing = this.closeArray();
    if (this.started) {
      return `${closing}}`;
    }
    return fixRoot(this.pending, this.context, this.rules, this.stats);
  }
}

/**
 * Streams a fixed copy of a GeoJSON document as text, counting into `stats`
 * as it goes; `fixBytes` is the public way in. A FeatureCollection is
 * written feature by feature, so memory follows the largest feature; a feature
 * that needed nothing keeps its original text, and members other than
 * `features` keep theirs, in their original order. Whitespace between the
 * parts is not kept. A Feature or a bare geometry at the root is fixed whole.
 * Throws `FixError`, before or part-way through, when the input is not valid
 * JSON or its root is not an object; the caller should discard what it wrote.
 */
export async function* fixGeoJson(
  chunks: AsyncIterable<Uint8Array>,
  context: RuleContext,
  rules: readonly Rule[],
  stats: FixStats,
): AsyncGenerator<string> {
  const writer = new FixWriter(context, rules, stats);
  for await (const batch of splitJson(chunks, { streamKey: "features" })) {
    let text = "";
    for (const event of batch) {
      switch (event.kind) {
        case "error":
          throw new FixError(`${event.message} (byte ${event.offset})`);
        case "value":
          throw new FixError(NOT_AN_OBJECT);
        case "arrayStart":
          if (event.key === undefined) {
            throw new FixError(NOT_AN_OBJECT);
          }
          text += writer.arrayStart();
          break;
        case "element":
          text += writer.element(event.bytes, event.offset);
          break;
        case "member":
          text += writer.member(event.key, event.bytes, event.offset);
          break;
      }
    }
    if (text !== "") {
      yield text;
    }
  }
  yield writer.end();
}
