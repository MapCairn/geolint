// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { batched, joined } from "./jsonWriter.js";
import { type FileReport, summarise } from "./report.js";
import {
  inputErrorText,
  placeOf,
  printable,
  summaryLine,
} from "./reportText.js";
import type { Severity } from "./types.js";

/** The workflow command for each severity: GitHub calls `info` a notice. */
const COMMANDS: Readonly<Record<Severity, string>> = {
  error: "error",
  warning: "warning",
  info: "notice",
};

/** The text of a workflow command, with the characters that end it escaped. */
function escapeData(text: string): string {
  return printable(text).replaceAll("%", "%25");
}

/** A property of a workflow command also escapes the characters that separate properties. */
function escapeProperty(text: string): string {
  return escapeData(text).replaceAll(":", "%3A").replaceAll(",", "%2C");
}

function annotation(
  command: string,
  file: string,
  title: string,
  message: string,
): string {
  return `::${command} file=${escapeProperty(file)},title=${escapeProperty(title)}::${escapeData(message)}\n`;
}

function* githubLines(reports: readonly FileReport[]): Generator<string> {
  for (const { file, report } of reports) {
    for (const finding of report.findings) {
      yield annotation(
        COMMANDS[finding.severity],
        file,
        finding.ruleId,
        `${finding.message} (${placeOf(finding)}, ${finding.confidence} confidence)`,
      );
    }
    if (report.inputError) {
      yield annotation(
        COMMANDS.error,
        file,
        "invalid-input",
        inputErrorText(report.inputError),
      );
    }
  }
  yield `${summaryLine(summarise(reports))}\n`;
}

/**
 * GitHub Actions workflow commands (`::error file=...,title=...::message`), one
 * for each finding, then the summary line, as pieces of about 64 KB produced one
 * at a time. Findings have no line numbers, so an annotation sits on the file and
 * the message carries the JSON pointer.
 */
export function githubReportPieces(
  reports: readonly FileReport[],
): Generator<string> {
  return batched(githubLines(reports));
}

/** The workflow commands of `githubReportPieces` as one string. */
export function formatGithub(reports: readonly FileReport[]): string {
  return joined(githubReportPieces(reports));
}
