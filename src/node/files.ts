// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { createReadStream } from "node:fs";
import { glob, stat } from "node:fs/promises";
import path from "node:path";
import { isReadableByExtension } from "./inputFormat.js";

/** The name that stands for standard input in the list of inputs. */
export const STDIN = "-";

/** Characters that make an argument a glob pattern rather than a path. */
const GLOB_CHARACTERS = /[*?[\]{}]/;

/** How much of a file to read at a time. */
const CHUNK_BYTES = 1024 * 1024;

/** What a directory input is searched for, and the folders it never enters. */
const DIRECTORY_GLOB = "**/*";
const SKIPPED_FOLDER = "node_modules";
/** The ending of a copy that `--fix` wrote: a directory input leaves such files out. */
export const FIXED_SUFFIX = ".fixed.geojson";

/** Thrown when an input argument matches nothing. */
export class NoMatchError extends Error {
  constructor(pattern: string, message = `No file matches ${pattern}.`) {
    super(message);
    this.name = "NoMatchError";
  }
}

/** Thrown when a directory input holds no file geolint reads. A `NoMatchError`, so callers that catch that one catch this. */
export class EmptyDirectoryError extends NoMatchError {
  constructor(directory: string) {
    super(directory, `No GeoJSON file in ${directory}.`);
    this.name = "EmptyDirectoryError";
  }
}

/** Whether the path is a directory, resolved against `cwd`. */
async function isDirectory(file: string, cwd: string): Promise<boolean> {
  try {
    return (await stat(path.resolve(cwd, file))).isDirectory();
  } catch {
    return false;
  }
}

/** Whether a path from a glob has a `node_modules` folder in it, whatever separator it uses. */
function inSkippedFolder(match: string): boolean {
  return match.split(/[\\/]/).includes(SKIPPED_FOLDER);
}

/**
 * The files under a directory whose extension names a format geolint reads
 * (`.geojson`, `.ndjson`, `.geojsonl` and `.geojsons`), as paths written from the directory
 * argument, sorted by name. `node_modules`, folders that start with a dot and
 * fixed copies are left out.
 */
async function directoryFiles(
  directory: string,
  cwd: string,
): Promise<string[]> {
  const matches: string[] = [];
  for await (const match of glob(DIRECTORY_GLOB, {
    cwd: path.resolve(cwd, directory),
    exclude: inSkippedFolder,
  })) {
    if (isReadableByExtension(match) && !match.endsWith(FIXED_SUFFIX)) {
      matches.push(path.join(directory, match));
    }
  }
  return matches.sort();
}

/** Whether something exists at the path, resolved against `cwd`. */
async function exists(file: string, cwd: string): Promise<boolean> {
  try {
    await stat(path.resolve(cwd, file));
    return true;
  } catch {
    return false;
  }
}

/**
 * Expands the input arguments to the files to lint, in argument order. An
 * argument that names something that exists is a path, even when its name has
 * glob characters in it (`data[1].geojson`); only an argument that does not is
 * read as a glob. A glob contributes its matches sorted by name, so the order
 * never depends on the file system. A plain path is kept as it is, and a missing
 * file is reported when it is read. `-` stays `-`. A file named twice, however the
 * path is written (`ok.geojson` and `./ok.geojson`), is read once, under the
 * first name. A directory stands for the GeoJSON and line-based files under it (see
 * `directoryFiles`). A file found through a glob or a directory for which
 * `isIgnored` is true is left out; a file named as a path is kept.
 */
export async function expandInputs(
  patterns: readonly string[],
  cwd: string,
  isIgnored: (file: string) => boolean = () => false,
): Promise<string[]> {
  const seen = new Set<string>();
  const files: string[] = [];
  const add = (file: string): void => {
    const key = file === STDIN ? file : path.resolve(cwd, file);
    if (!seen.has(key)) {
      seen.add(key);
      files.push(file);
    }
  };
  const addFound = (found: readonly string[]): void => {
    found.filter((file) => !isIgnored(path.resolve(cwd, file))).forEach(add);
  };
  for (const pattern of patterns) {
    if (pattern !== STDIN && (await isDirectory(pattern, cwd))) {
      const inDirectory = await directoryFiles(pattern, cwd);
      if (inDirectory.length === 0) {
        throw new EmptyDirectoryError(pattern);
      }
      addFound(inDirectory);
      continue;
    }
    if (
      pattern === STDIN ||
      !GLOB_CHARACTERS.test(pattern) ||
      (await exists(pattern, cwd))
    ) {
      add(pattern);
      continue;
    }
    const matches: string[] = [];
    for await (const match of glob(pattern, { cwd })) {
      matches.push(match);
    }
    if (matches.length === 0) {
      throw new NoMatchError(pattern);
    }
    addFound(matches.sort());
  }
  return files;
}

/** The bytes of a file, as a stream of chunks. */
export function fileChunks(file: string): AsyncIterable<Uint8Array> {
  return createReadStream(file, { highWaterMark: CHUNK_BYTES });
}
