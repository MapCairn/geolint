// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** The files `makeSampleDirectory` writes, relative to the directory. */
const SAMPLE_FILES: readonly string[] = [
  "b.geojson",
  "a.geojson",
  "nested/c.geojson",
  "other.txt",
];

/** Writes a GeoJSON point at `file`; the default is a point with nothing to repair. */
export function writePoint(
  file: string,
  coordinates: readonly number[] = [1, 2],
): void {
  writeFileSync(file, JSON.stringify({ type: "Point", coordinates }));
}

/**
 * Makes a new temporary directory with `a.geojson`, `b.geojson`,
 * `nested/c.geojson` and `other.txt` in it, each a clean point, and returns its
 * path. The caller removes it.
 */
export function makeSampleDirectory(prefix: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  mkdirSync(path.join(directory, "nested"));
  for (const file of SAMPLE_FILES) {
    writePoint(path.join(directory, file));
  }
  return directory;
}
