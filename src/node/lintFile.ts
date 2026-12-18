// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

import { lstat } from "node:fs/promises";
import { errorMessage } from "../engine/errorMessage.js";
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
import type { Finding, Rule, Severity } from "../engine/types.js";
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
  /** A severity to give every finding of a rule, by rule id; a rule not named keeps its own. */
  readonly severity: Readonly<Record<string, Severity>>;
  /**
   * Repair the file before linting it: `"copy"` writes the fixed copy beside it
   * (see `fixedPathFor`) and lints the copy, `"write"` replaces the file itself
   * with the repaired text. Left out, the file is only linted.
   */
  readonly fix?: "copy" | "write";
  /** How to read the file. Left out, the extension decides (see `inputFormatOf`). */
  readonly inputFormat?: InputFormat;
  /**
   * With `fix: "write"`, leave the file unchanged when it is a symbolic link, and lint
   * it as it is. The command sets it for a file found through a directory or a
   * glob, so expanding a folder never rewrites a file outside it. Left out, a
   * link is written through.
   */
  readonly skipLink?: boolean;
}

/** Why `--write` left a link found through a directory or a glob alone. */
const FOUND_LINK =
  "it is a symbolic link found through a directory or a glob; name it on the command line to write through it.";

function unreadable(file: string, error: unknown): FileReport {
  return {
    file,
    report: {
      findings: [],
      featureCount: 0,
      inputError: {
        message: errorMessage(error),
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
  const located = (finding: Finding): Finding => ({
    ...finding,
    ...places.get(finding.path),
  });
  return { ...report, findings: report.findings.map(located) };
}

/** What `applyFix` leaves to lint: the file to read, the name to show for it, and a note on standard error. */
interface Applied {
  readonly target: string;
  readonly shown: string;
  readonly note: string;
}

/**
 * Repairs the file as `mode` says. When nothing is written the original is
 * linted, and the note says why.
 */
async function applyFix(
  task: FileTask,
  mode: NonNullable<FileTask["fix"]>,
  rules: readonly Rule[],
  format: InputFormat,
): Promise<Applied> {
  if (
    mode === "write" &&
    task.skipLink === true &&
    (await lstat(task.path)).isSymbolicLink()
  ) {
    return {
      target: task.path,
      shown: task.file,
      note: `${task.file}: nothing written: ${FOUND_LINK}`,
    };
  }
  const context = await buildContext({});
  const repair = mode === "write" ? fixInPlace : fixFile;
  const outcome = await repair(task.path, context, rules, format);
  if (outcome.written === undefined) {
    return {
      target: task.path,
      shown: task.file,
      note: `${task.file}: nothing written: ${outcome.problem}`,
    };
  }
  const shown = mode === "write" ? task.file : fixedPathFor(task.file, format);
  return {
    target: outcome.written,
    shown,
    note: `${task.file}: wrote ${shown} (${outcome.stats.changed} of ${outcome.stats.features} features changed)`,
  };
}

/**
 * Lints one file from disk. With `fix`, it first repairs the file (into a copy
 * beside it, or the file itself) and lints the result, so what is reported is
 * what is left to repair by hand. A file that cannot be opened or read becomes
 * a report with an input error, not an exception, and so does any other failure
 * of this one file, so one bad file never discards the reports of the others.
 * Only a bad request (an unknown rule or region) is thrown.
 */
export async function lintFile(task: FileTask): Promise<FileReport> {
  try {
    // First, so a request for a rule that does not exist fails before a file is opened.
    const active = activeRules(allRules, task.ignore);
    const inputFormat = task.inputFormat ?? inputFormatOf(task.file);
    // A truthiness test, so the 1.x `fix: false` still only lints rather than writing a copy.
    const applied = task.fix
      ? await applyFix(task, task.fix, active, inputFormat)
      : undefined;
    const target = applied?.target ?? task.path;
    const linted = await lintBytes(fileChunks(target), {
      regions: task.regions,
      ignore: task.ignore,
      severity: task.severity,
      countries: loadCountries,
      reader: INPUT_FORMATS[inputFormat],
    });
    const report =
      inputFormat === "geojson" ? await withPlaces(target, linted) : linted;
    return {
      file: applied?.shown ?? task.file,
      report,
      notes: applied === undefined ? [] : [applied.note],
    };
  } catch (error) {
    if (error instanceof LintUsageError) {
      throw error;
    }
    return unreadable(task.file, error);
  }
}
