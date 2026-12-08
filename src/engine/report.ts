// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { batched, joined, jsonPieces } from "./jsonWriter.js";
import type { LintReport } from "./lint.js";
import type { Finding, InputError, Severity } from "./types.js";

/** The report for one named input. */
export interface FileReport {
  /** The name shown to the user: a path, or `<stdin>`. */
  readonly file: string;
  readonly report: LintReport;
  /** Things to tell the user besides findings, such as where a fixed copy was written. */
  readonly notes?: readonly string[];
}

/** How many findings there are of each severity. */
export interface Summary {
  readonly files: number;
  readonly errors: number;
  readonly warnings: number;
  readonly infos: number;
  /** How many inputs could not be read to the end. */
  readonly unreadable: number;
}

/** The exit codes of the command. */
export const EXIT = {
  clean: 0,
  warnings: 1,
  errors: 2,
  unreadable: 3,
} as const;

function count(findings: readonly Finding[], severity: Severity): number {
  return findings.filter((finding) => finding.severity === severity).length;
}

/** Totals across the reports. */
export function summarise(reports: readonly FileReport[]): Summary {
  const findings = reports.flatMap((entry) => entry.report.findings);
  return {
    files: reports.length,
    errors: count(findings, "error"),
    warnings: count(findings, "warning"),
    infos: count(findings, "info"),
    unreadable: reports.filter((entry) => entry.report.inputError !== undefined)
      .length,
  };
}

/** The lowest severity that makes the command fail: `error` lets warnings through. */
export type FailOn = "error" | "warning";

/**
 * The exit code for the reports: 3 when any input was unreadable or invalid, 2
 * when there is an error, 1 when there are only warnings, otherwise 0. Findings
 * of `info` severity never change the code, and with `failOn` set to
 * `error` neither do warnings.
 */
export function exitCodeFor(
  reports: readonly FileReport[],
  failOn: FailOn = "warning",
): number {
  const summary = summarise(reports);
  if (summary.unreadable > 0) {
    return EXIT.unreadable;
  }
  if (summary.errors > 0) {
    return EXIT.errors;
  }
  return summary.warnings > 0 && failOn === "warning"
    ? EXIT.warnings
    : EXIT.clean;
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

function isControl(code: number): boolean {
  return code < SPACE || (code >= DELETE && code <= LAST_C1_CONTROL);
}

function escapeControl(code: number): string {
  if (code === NEWLINE) {
    return "\\n";
  }
  if (code === TAB) {
    return "\\t";
  }
  return `\\x${code.toString(HEX).padStart(2, "0")}`;
}

/**
 * Replaces control characters (an escape sequence in a `crs` name that a message
 * echoes, a newline in a file name) with `\xNN`, `\n` or `\t`, so that text output
 * cannot move the cursor, change colours or split a finding over two lines.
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

/** How the text report is written. */
export interface TextOptions {
  /** Colour the severity of each finding with ANSI escape codes. Off by default. */
  readonly color?: boolean;
}

const RESET = "\u001b[0m";
const SEVERITY_COLORS: Readonly<Record<Severity, string>> = {
  error: "\u001b[31m",
  warning: "\u001b[33m",
  info: "\u001b[36m",
};

function paint(severity: Severity, color: boolean): string {
  return color ? `${SEVERITY_COLORS[severity]}${severity}${RESET}` : severity;
}

/** The place a finding names: its JSON pointer, or `(document)` for the root. */
export function placeOf(finding: Finding): string {
  return finding.path === "" ? "(document)" : printable(finding.path);
}

function findingLine(file: string, finding: Finding, color: boolean): string {
  const place = placeOf(finding);
  return `${printable(file)}: ${paint(finding.severity, color)} ${finding.ruleId} (${finding.confidence} confidence) ${place} ${printable(finding.message)}`;
}

/** What an input that could not be read says, after its file name and severity. */
export function inputErrorText(error: InputError): string {
  const where = error.offset === 0 ? "" : ` past byte ${error.offset}`;
  return `could not be read${where}: ${printable(error.message)}`;
}

function inputErrorLine(
  file: string,
  error: InputError,
  color: boolean,
): string {
  return `${printable(file)}: ${paint("error", color)} invalid-input ${inputErrorText(error)}`;
}

/** The last line of a text report: the counts, with no newline. */
export function summaryLine(reports: readonly FileReport[]): string {
  const summary = summarise(reports);
  const unreadable =
    summary.unreadable > 0 ? `, ${summary.unreadable} unreadable` : "";
  return `${plural(summary.errors, "error")}, ${plural(summary.warnings, "warning")}, ${summary.infos} info${unreadable} in ${plural(summary.files, "file")}.`;
}

function* textLines(
  reports: readonly FileReport[],
  color: boolean,
): Generator<string> {
  for (const { file, report } of reports) {
    for (const finding of report.findings) {
      yield `${findingLine(file, finding, color)}\n`;
    }
    if (report.inputError) {
      yield `${inputErrorLine(file, report.inputError, color)}\n`;
    }
  }
  yield `${summaryLine(reports)}\n`;
}

/**
 * The plain text of `formatText` as pieces of about 64 KB produced one at a
 * time, so a report of millions of findings is never one string and a caller
 * that waits between pieces holds only one.
 */
export function textReportPieces(
  reports: readonly FileReport[],
  options: TextOptions = {},
): Generator<string> {
  return batched(textLines(reports, options.color === true));
}

/**
 * Plain text, one line for each finding and a summary line, the order that the
 * reports were given in. A line has the file, the severity, the rule id, the
 * confidence, the JSON pointer and the message, so it greps well. A string is
 * limited to about 536 million characters; use `textReportPieces` for more.
 */
export function formatText(
  reports: readonly FileReport[],
  options: TextOptions = {},
): string {
  return joined(textReportPieces(reports, options));
}

/**
 * The JSON of `formatJson` as pieces of about 64 KB produced one at a time,
 * byte for byte the same, so a report of millions of findings is never one
 * string and a caller that waits between pieces holds only one.
 */
export function jsonReportPieces(
  reports: readonly FileReport[],
): Generator<string> {
  return jsonPieces({
    version: 1,
    files: reports.map(({ file, report }) => ({
      file,
      featureCount: report.featureCount,
      findings: report.findings,
      inputError: report.inputError ?? null,
    })),
    summary: summarise(reports),
  });
}

/**
 * Machine-readable JSON with a version number, one entry for each file and a
 * summary. The shape is the package's public output format. A string is
 * limited to about 536 million characters; use `jsonReportPieces` for more.
 */
export function formatJson(reports: readonly FileReport[]): string {
  return joined(jsonReportPieces(reports));
}
