// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  type Config,
  type FileOptions,
  parseConfig,
  resolveFileOptions,
} from "../engine/config.js";
import { LintUsageError } from "../engine/lint.js";
import { isFileSystemError } from "./fileSystemErrors.js";

/** The name the command looks for, in the working directory and each folder above it. */
export const CONFIG_FILE = "geolint.config.json";

/** Whether there is a regular file at the path. */
async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/**
 * The configuration file nearest to `cwd`: the first `geolint.config.json` in
 * `cwd` or a folder above it, or undefined when there is none.
 */
export async function findConfigFile(cwd: string): Promise<string | undefined> {
  let folder = path.resolve(cwd);
  for (;;) {
    const candidate = path.join(folder, CONFIG_FILE);
    if (await isFile(candidate)) {
      return candidate;
    }
    const parent = path.dirname(folder);
    if (parent === folder) {
      return undefined;
    }
    folder = parent;
  }
}

/**
 * Reads and checks a configuration file. Every failure is a `LintUsageError`
 * that names the file: it could not be read, it is not JSON, or its contents
 * are wrong (see `parseConfig`).
 */
export async function loadConfig(file: string): Promise<Config> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (isFileSystemError(error)) {
      throw new LintUsageError(
        `Config file ${file} could not be read: ${error.code}.`,
      );
    }
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new LintUsageError(
      `${file}: not valid JSON: ${(error as Error).message}`,
    );
  }
  return parseConfig(value, file);
}

/** What the configuration says about one file. */
export interface ConfigResolver {
  /** Whether an `ignores` glob matches the file (an absolute path). */
  ignored(file: string): boolean;
  /** The options for the file, or for standard input when it is undefined. */
  optionsFor(file: string | undefined): FileOptions;
}

/** The path of `file` below `folder` with `/` between parts, or undefined when it is not below it. */
function relativeInside(folder: string, file: string): string | undefined {
  const relative = path.relative(folder, file);
  if (
    relative === "" ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return undefined;
  }
  return relative.split(path.sep).join("/");
}

/**
 * Answers questions about files from a configuration. A glob is tested against
 * the path of the file relative to `folder` (the folder the configuration file
 * is in) written with `/`, so the same configuration means the same on every
 * system; a file outside `folder` matches no glob. The tree is never walked.
 */
export function createResolver(config: Config, folder: string): ConfigResolver {
  const matches = (file: string, globs: readonly string[]): boolean => {
    const relative = relativeInside(folder, file);
    return (
      relative !== undefined &&
      globs.some((glob) => path.posix.matchesGlob(relative, glob))
    );
  };
  return {
    ignored: (file) => matches(file, config.ignores ?? []),
    optionsFor: (file) =>
      resolveFileOptions(
        config,
        file === undefined
          ? []
          : (config.overrides ?? []).filter((override) =>
              matches(file, override.files),
            ),
      ),
  };
}
