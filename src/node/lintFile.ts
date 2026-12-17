// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import {
  activeRules,
  buildContext,
  type LintReport,
  LintUsageError,
  lintBytes,
} from "../engine/lint.js";
import { locatePointers } from "../engine/locate.js";
import { loadCountries } from "../engine/regions/index.js";
import type { FileReport } from "../engine/report.js";
import { rules as allRules } from "../engine/rules/index.js";
import type { Finding, Severity } from "../engine/types.js";
import { fileChunks } from "./files.js";
import { fixedPathFor, fixFile, fixInPlace } from "./fixFile.js";
import {
  INPUT_FORMATS,
  type InputFormat,
  inputFormatOf,
} from "./inputFormat.js";

/** One file to lint, as plain data so it can cross to a worker thread. */
export interface FileTask {
  /** The name shown in reports, as the user gave it. */
  readonly file: string;
  /** Where to read it: `file` resolved against the working directory. */
  readonly path: string;
  readonly regions: readonly string[];
  readonly ignore: readonly string[];
  /** A severity to give every finding of a rule, by rule id. Optional, so a task written for 1.0.0 still works. */
  readonly severity?: Readonly<Record<string, Severity>>;
  /** Write `<name>.fixed.geojson` and lint that copy instead of the original. */
  readonly fix: boolean;
  /** With `fix`, replace the file itself with the repaired text instead of writing a copy. */
  readonly write?: boolean;
  /** How to read the file. Left out, the extension decides (see `inputFormatOf`). */
  readonly inputFormat?: InputFormat;
}

function unreadable(file: string, error: unknown): FileReport {
  return {
    file,
    report: {
      findings: [],
      featureCount: 0,
      inputError: {
        message: error instanceof Error ? error.message : String(error),
        offset: 0,
      },
    },
  };
}

/**
 * Gives each finding the line and column of its value, reading `path` a second
 * time. A file with no findings is not read again.
 */
async function withPlaces(
  path: string,
  report: LintReport,
): Promise<LintReport> {
  if (report.findings.length === 0) {
    return report;
  }
  const places = await locatePointers(
    fileChunks(path),
    new Set(report.findings.map((finding) => finding.path)),
  );
  const located = (finding: Finding): Finding => {
    const place = places.get(finding.path);
    return place === undefined ? finding : { ...finding, ...place };
  };
  return { ...report, findings: report.findings.map(located) };
}

/**
 * Lints one file from disk. With `fix`, it first writes a fixed copy next to
 * the file (never changing the file) and lints the copy, so what is reported is
 * what is left to repair by hand. A file that cannot be opened or read becomes
 * a report with an input error, not an exception, and so does any other failure
 * of this one file, so one bad file never discards the reports of the others.
 * Only a bad request (an unknown rule or region) is thrown.
 */
export async function lintFile(task: FileTask): Promise<FileReport> {
  try {
    const active = activeRules(allRules, task.ignore);
    let target = task.path;
    let shown = task.file;
    const notes: string[] = [];
    const inputFormat = task.inputFormat ?? inputFormatOf(task.file);
    if (task.fix && inputFormat !== "geojson") {
      notes.push(
        `${task.file}: nothing written: --fix repairs GeoJSON documents, not ${inputFormat}.`,
      );
    } else if (task.fix) {
      const context = await buildContext({});
      const outcome = await (task.write ? fixInPlace : fixFile)(
        task.path,
        context,
        active,
      );
      if (outcome.written === undefined) {
        notes.push(`${task.file}: nothing written: ${outcome.problem}`);
      } else {
        target = outcome.written;
        shown = task.write ? task.file : fixedPathFor(task.file);
        notes.push(
          `${task.file}: wrote ${shown} (${outcome.stats.changed} of ${outcome.stats.features} features changed)`,
        );
      }
    }
    const linted = await lintBytes(fileChunks(target), {
      regions: task.regions,
      ignore: task.ignore,
      severity: task.severity,
      countries: loadCountries,
      reader: INPUT_FORMATS[inputFormat],
    });
    const report =
      inputFormat === "geojson" ? await withPlaces(target, linted) : linted;
    return { file: shown, report, notes };
  } catch (error) {
    if (error instanceof LintUsageError) {
      throw error;
    }
    return unreadable(task.file, error);
  }
}
