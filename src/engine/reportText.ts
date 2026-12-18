// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import type { Finding, InputError } from "./types.js";

// Text shared by the formats that print a finding for a person: the text and GitHub reports.

/** How many findings there are of each severity. */
export interface Summary {
  readonly files: number;
  readonly errors: number;
  readonly warnings: number;
  readonly infos: number;
  /** How many inputs could not be read to the end. */
  readonly unreadable: number;
}

function plural(amount: number, word: string): string {
  return `${amount} ${word}${amount === 1 ? "" : "s"}`;
}

const NEWLINE = 0x0a;
const SPACE = 0x20;
const DELETE = 0x7f;
const LAST_C1_CONTROL = 0x9f;
const TAB = 0x09;
const HEX = 16;
const LINE_SEPARATOR = 0x2028;
const PARAGRAPH_SEPARATOR = 0x2029;
/** U+202A to U+202E, the bidirectional embeddings and overrides. */
const FIRST_BIDI_EMBEDDING = 0x202a;
const LAST_BIDI_EMBEDDING = 0x202e;
/** U+2066 to U+2069, the bidirectional isolates. */
const FIRST_BIDI_ISOLATE = 0x2066;
const LAST_BIDI_ISOLATE = 0x2069;
/** Escapes of a code above this are `\uXXXX`; the rest are `\xNN`. */
const LAST_TWO_DIGIT_CODE = 0xff;

/**
 * Whether the character is escaped: a C0 or C1 control, a line or paragraph
 * separator, or a bidirectional control, which can make text read in another
 * order than it is stored.
 */
function isControl(code: number): boolean {
  return (
    code < SPACE ||
    (code >= DELETE && code <= LAST_C1_CONTROL) ||
    code === LINE_SEPARATOR ||
    code === PARAGRAPH_SEPARATOR ||
    (code >= FIRST_BIDI_EMBEDDING && code <= LAST_BIDI_EMBEDDING) ||
    (code >= FIRST_BIDI_ISOLATE && code <= LAST_BIDI_ISOLATE)
  );
}

function escapeControl(code: number): string {
  if (code === NEWLINE) {
    return "\\n";
  }
  if (code === TAB) {
    return "\\t";
  }
  const digits = code > LAST_TWO_DIGIT_CODE ? 4 : 2;
  const marker = code > LAST_TWO_DIGIT_CODE ? "u" : "x";
  return `\\${marker}${code.toString(HEX).padStart(digits, "0")}`;
}

/**
 * Replaces control characters (an escape sequence in a `crs` name that a message
 * echoes, a newline in a file name) with `\xNN`, `\n` or `\t`, and line
 * separators and bidirectional controls with `\uNNNN`, so that text output
 * cannot move the cursor, change colours, reorder what is shown or split a
 * finding over two lines.
 * A text with none comes back as it is, and one with some is cut and joined in
 * one go, because adding a character at a time to a string builds a chain of
 * nodes that costs several kilobytes for every finding until it is flattened.
 */
export function printable(text: string): string {
  const parts: string[] = [];
  let kept = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (isControl(code)) {
      parts.push(text.slice(kept, index), escapeControl(code));
      kept = index + 1;
    }
  }
  if (parts.length === 0) {
    return text;
  }
  parts.push(text.slice(kept));
  return parts.join("");
}

/** The file name, followed by `:line:column` when the finding has a place: what an editor or `grep -n` expects. */
export function fileWithPlace(file: string, finding: Finding): string {
  const name = printable(file);
  return finding.line === undefined || finding.column === undefined
    ? name
    : `${name}:${finding.line}:${finding.column}`;
}

/** The place a finding names: its JSON pointer, or `(document)` for the root. */
export function placeOf(finding: Finding): string {
  return finding.path === "" ? "(document)" : printable(finding.path);
}

/** What an input that could not be read says, after its file name and severity. */
export function inputErrorText(error: InputError): string {
  const where = error.offset === 0 ? "" : ` past byte ${error.offset}`;
  return `could not be read${where}: ${printable(error.message)}`;
}

/** The last line of a text report: the counts, with no newline. */
export function summaryLine(summary: Summary): string {
  const unreadable =
    summary.unreadable > 0 ? `, ${summary.unreadable} unreadable` : "";
  return `${plural(summary.errors, "error")}, ${plural(summary.warnings, "warning")}, ${summary.infos} info${unreadable} in ${plural(summary.files, "file")}.`;
}
