// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import type { Stats } from "node:fs";
import {
  chmod,
  mkdtemp,
  open,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import path from "node:path";
import { FixError, type FixStats, fixGeoJson } from "../engine/fix.js";
import { fixNdjson, fixSequence } from "../engine/fixDelimited.js";
import { LintUsageError } from "../engine/lint.js";
import type { Rule, RuleContext } from "../engine/types.js";
import { isReplaceFailure } from "./fileSystemErrors.js";
import { fileChunks } from "./files.js";
import {
  CANONICAL_EXTENSION,
  FIXED_MARK,
  type InputFormat,
  inputFormatOf,
  isFixedCopy,
} from "./inputFormat.js";

/** How much fixed text is gathered before it is written, so a large file is not written in tiny pieces. */
const WRITE_BATCH_CHARACTERS = 1024 * 1024;

/** Why no copy is written for a file in which no feature changed. */
const NOTHING_TO_REPAIR = "no feature needed a repair";

/**
 * Where the fixed copy of `file` goes: next to it, with an extension that
 * names what the copy holds, so it is read the same way again. A GeoJSON file
 * gets `.fixed.geojson` in place of its extension (`data.geojson` and
 * `data.json` both give `data.fixed.geojson`). A line-based file keeps its
 * extension when that names `format` (`rows.ndjson` gives `rows.fixed.ndjson`),
 * and otherwise, when `--input-format` chose the format, gets the extension of
 * that format (`rows.txt` read as `ndjson` gives `rows.fixed.ndjson`). It is
 * never the same path as the input.
 */
export function fixedPathFor(
  file: string,
  format: InputFormat = inputFormatOf(file),
): string {
  const { dir, name, ext } = path.parse(file);
  const keepsExtension = format !== "geojson" && inputFormatOf(file) === format;
  const extension = keepsExtension ? ext : CANONICAL_EXTENSION[format];
  return path.join(dir, `${name}${FIXED_MARK}${extension}`);
}

/** What `planFixInputs` decided. */
export interface FixPlan {
  /** The files to write fixed copies of, in the order they were given. */
  readonly inputs: readonly string[];
  /** The files left out because they are fixed copies already. */
  readonly skipped: readonly string[];
}

/**
 * Chooses the files `--fix` writes copies of. A file that is a fixed copy
 * already (its name ends `.fixed.` and an extension geolint reads) is left out, so running a glob twice
 * does not write `.fixed.fixed.geojson`. Two files that would write the same copy
 * (`x.geojson` and `x.json` both give `x.fixed.geojson`) are refused, because
 * the second would overwrite the first; the error names both.
 */
export function planFixInputs(
  files: readonly string[],
  cwd: string,
  format?: InputFormat,
): FixPlan {
  const inputs: string[] = [];
  const skipped: string[] = [];
  const writers = new Map<string, string>();
  for (const file of files) {
    if (isFixedCopy(file)) {
      skipped.push(file);
      continue;
    }
    const copy = path.resolve(cwd, fixedPathFor(file, format));
    const other = writers.get(copy);
    if (other !== undefined) {
      throw new LintUsageError(
        `--fix would write ${fixedPathFor(file, format)} for both ${other} and ${file}. Fix them in separate runs.`,
      );
    }
    writers.set(copy, file);
    inputs.push(file);
  }
  return { inputs, skipped };
}

/** The start of the name of the directory a copy is written in before it is moved into place. */
const WORK_DIRECTORY_PREFIX = ".geolint-fix-";

/** What `fixFile` did. */
export interface FixOutcome {
  /** The fixed copy, or undefined when none was written. */
  readonly written: string | undefined;
  readonly stats: FixStats;
  /** Why nothing was written, when that is so. */
  readonly problem: string | undefined;
}

/** Why a file is not replaced when something else wrote to it while it was being repaired. */
const CHANGED_WHILE_FIXING = "the file changed while it was being repaired";

/** Why a read-only file is not replaced. */
const READ_ONLY = "the file is read-only";

/** The permission bit that lets the owner write. */
const OWNER_WRITE = 0o200;

/** Whether `file` is no longer the file `before` described, judged by its size and modification time. */
async function changedSince(file: string, before: Stats): Promise<boolean> {
  const now = await stat(file);
  return now.size !== before.size || now.mtimeMs !== before.mtimeMs;
}

/** How a format is repaired: the text it streams, and what follows the last of it. */
interface FixMethod {
  readonly stream: typeof fixGeoJson;
  /** A GeoJSON document is written without a final line end, so one is added; a line-based file keeps the line end it had. */
  readonly trailer: string;
}

const FIX_METHODS: Readonly<Record<InputFormat, FixMethod>> = {
  geojson: { stream: fixGeoJson, trailer: "\n" },
  ndjson: { stream: fixNdjson, trailer: "" },
  "geojson-seq": { stream: fixSequence, trailer: "" },
};

/** Streams the fixed text of `file` into a new file at `temporary`, in large writes. */
async function writeFixedText(
  temporary: string,
  file: string,
  context: RuleContext,
  rules: readonly Rule[],
  stats: FixStats,
  format: InputFormat,
): Promise<void> {
  const { stream, trailer } = FIX_METHODS[format];
  const handle = await open(temporary, "w");
  try {
    let batch = "";
    for await (const text of stream(fileChunks(file), context, rules, stats)) {
      batch += text;
      if (batch.length >= WRITE_BATCH_CHARACTERS) {
        await handle.write(batch);
        batch = "";
      }
    }
    await handle.write(`${batch}${trailer}`);
  } finally {
    await handle.close();
  }
}

/**
 * The outcome for an error that means the result cannot be put where it
 * belongs (a folder that is not writable, a file in use). Any other error is
 * thrown again: it is about the input or the run, not about the destination.
 */
function cannotPlace(
  error: unknown,
  stats: FixStats,
  original: Stats | undefined,
): FixOutcome {
  if (!isReplaceFailure(error)) {
    throw error;
  }
  const what =
    original === undefined ? "write the fixed copy" : "replace the file";
  return {
    written: undefined,
    stats,
    problem: `cannot ${what}: ${error.message}`,
  };
}

/**
 * Writes the repaired text of `file` to `target`. It is written inside a new
 * directory that only this call uses, beside the target, and moved into place
 * only when the whole input was read, so a truncated or invalid input leaves no
 * half-written file and two runs cannot share a temporary file. With
 * `original` (the state of the file being replaced), the new file is given its
 * permissions, and nothing is moved into place if the file changed meanwhile.
 */
async function fixInto(
  file: string,
  target: string,
  original: Stats | undefined,
  context: RuleContext,
  rules: readonly Rule[],
  format: InputFormat,
): Promise<FixOutcome> {
  const stats: FixStats = { features: 0, changed: 0 };
  let workDirectory: string;
  try {
    workDirectory = await mkdtemp(
      path.join(path.dirname(target), WORK_DIRECTORY_PREFIX),
    );
  } catch (error) {
    return cannotPlace(error, stats, original);
  }
  try {
    const temporary = path.join(workDirectory, "copy");
    await writeFixedText(temporary, file, context, rules, stats, format);
    if (stats.changed === 0) {
      return { written: undefined, stats, problem: NOTHING_TO_REPAIR };
    }
    if (original !== undefined && (await changedSince(target, original))) {
      return { written: undefined, stats, problem: CHANGED_WHILE_FIXING };
    }
    try {
      if (original !== undefined) {
        await chmod(temporary, original.mode);
      }
      await rename(temporary, target);
    } catch (error) {
      return cannotPlace(error, stats, original);
    }
    return { written: target, stats, problem: undefined };
  } catch (error) {
    if (error instanceof FixError) {
      return { written: undefined, stats, problem: error.message };
    }
    throw error;
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}

/**
 * Writes a fixed copy of `file` beside it and leaves the original alone. The
 * file is read as `format`, which is the one its extension names when left out.
 */
export function fixFile(
  file: string,
  context: RuleContext,
  rules: readonly Rule[],
  format: InputFormat = inputFormatOf(file),
): Promise<FixOutcome> {
  return fixInto(
    file,
    fixedPathFor(file, format),
    undefined,
    context,
    rules,
    format,
  );
}

/**
 * Replaces `file` with its repaired text. A symbolic link is written through,
 * so the link stays and its target changes, and the file keeps its permissions.
 * A file in which nothing needed repair, that could not be read to its end,
 * that is read-only or that changed while it was being repaired is not touched,
 * and neither is a file that cannot be replaced (its folder is not writable, or
 * it is in use): the outcome says why. Other names for the same file (a hard
 * link) keep the old text, because the file is replaced, not rewritten.
 */
export async function fixInPlace(
  file: string,
  context: RuleContext,
  rules: readonly Rule[],
  format: InputFormat = inputFormatOf(file),
): Promise<FixOutcome> {
  const real = await realpath(file);
  const original = await stat(real);
  if ((original.mode & OWNER_WRITE) === 0) {
    return {
      written: undefined,
      stats: { features: 0, changed: 0 },
      problem: READ_ONLY,
    };
  }
  return fixInto(real, real, original, context, rules, format);
}
