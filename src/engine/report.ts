// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { batched, joined, jsonPieces } from "./jsonWriter.js";
import type { LintReport } from "./lint.js";
import {
  fileWithPlace,
  inputErrorText,
  placeOf,
  printable,
  type Summary,
  summaryLine,
} from "./reportText.js";
import type { Finding, InputError, Severity } from "./types.js";

export type { Summary };

/** The report for one named input. */
export interface FileReport {
  /** The name shown to the user: a path, or `<stdin>`. */
  readonly file: string;
  readonly report: LintReport;
  /** Things to tell the user besides findings, such as where a fixed copy was written. */
  readonly notes?: readonly string[];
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

function findingLine(file: string, finding: Finding, color: boolean): string {
  const place = placeOf(finding);
  return `${fileWithPlace(file, finding)}: ${paint(finding.severity, color)} ${finding.ruleId} (${finding.confidence} confidence) ${place} ${printable(finding.message)}`;
}

function inputErrorLine(
  file: string,
  error: InputError,
  color: boolean,
): string {
  return `${printable(file)}: ${paint("error", color)} invalid-input ${inputErrorText(error)}`;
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
  yield `${summaryLine(summarise(reports))}\n`;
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
