// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Finding } from "../engine/types.js";
import * as files from "./files.js";
import { type FileTask, lintFile } from "./lintFile.js";

vi.mock("./files.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./files.js")>();
  return { ...actual, fileChunks: vi.fn(actual.fileChunks) };
});

const RING = [
  [0, 0],
  [0, 1],
  [1, 1],
  [1, 0],
  [0, 0],
];
const feature = (geometry: unknown) => ({
  type: "Feature",
  properties: { name: "é😀" },
  geometry,
});
/** Pretty-printed, so findings are on many different lines, with text before them that is not ASCII. */
const DOCUMENT = JSON.stringify(
  {
    type: "FeatureCollection",
    features: [
      feature({ type: "Point", coordinates: [18.4, -33.9] }),
      feature({ type: "Polygon", coordinates: [RING] }),
      feature({ type: "Point", coordinates: [0, 0] }),
      feature({ type: "Polygon", coordinates: [[...RING].slice(0, 4)] }),
    ],
  },
  undefined,
  2,
);

/** The value a JSON pointer names. */
function valueAt(document: unknown, pointer: string): unknown {
  let value = document;
  for (const raw of pointer === "" ? [] : pointer.slice(1).split("/")) {
    const key = raw.replaceAll("~1", "/").replaceAll("~0", "~");
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/** The first character of a finding's value, read from the file at its line and column. */
function characterAt(text: string, finding: Finding): string | undefined {
  const line = text.split("\n")[(finding.line ?? 0) - 1];
  return line === undefined ? undefined : [...line][(finding.column ?? 0) - 1];
}

describe("lintFile with positions", () => {
  let dir: string;
  const write = (name: string, text: string) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
    return path.join(dir, name);
  };

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "geolint-places-"));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const task = (file: string, fix?: "copy"): FileTask => ({
    file,
    path: file,
    regions: [],
    ignore: [],
    severity: {},
    fix,
  });

  it("gives every finding the line and column where its value starts", async () => {
    const file = write("many.geojson", DOCUMENT);
    const { report } = await lintFile(task(file));
    const document = JSON.parse(DOCUMENT);
    expect(report.findings.length).toBeGreaterThan(2);
    for (const finding of report.findings) {
      const expected = JSON.stringify(valueAt(document, finding.path))[0];
      expect(characterAt(DOCUMENT, finding), finding.path).toBe(expected);
    }
  });

  it("finds the places in the fixed copy when it lints one", async () => {
    const file = write("tofix.geojson", DOCUMENT);
    const { file: shown, report } = await lintFile(task(file, "copy"));
    expect(shown).toMatch(/tofix\.fixed\.geojson$/);
    const fixed = readFileSync(
      shown.startsWith(dir) ? shown : path.join(dir, shown),
      "utf8",
    );
    const document = JSON.parse(fixed);
    for (const finding of report.findings) {
      expect(characterAt(fixed, finding), finding.path).toBe(
        JSON.stringify(valueAt(document, finding.path))[0],
      );
    }
  });

  it("reads a file with no findings once, and one with findings twice", async () => {
    const reads = vi.mocked(files.fileChunks);
    const clean = write(
      "clean.geojson",
      JSON.stringify({
        type: "FeatureCollection",
        features: [feature({ type: "Point", coordinates: [18.4, -33.9] })],
      }),
    );
    reads.mockClear();
    expect((await lintFile(task(clean))).report.findings).toEqual([]);
    expect(reads).toHaveBeenCalledTimes(1);
    reads.mockClear();
    await lintFile(task(write("dirty.geojson", DOCUMENT)));
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("gives a finding about a missing member the place of its nearest value", async () => {
    const file = write(
      "bare.geojson",
      '{\n  "type": "Feature",\n  "properties": {},\n  "geometry": {\n    "type": "Point"\n  }\n}',
    );
    const { report } = await lintFile(task(file));
    expect(report.findings.length).toBeGreaterThan(0);
    for (const finding of report.findings) {
      const place = { line: finding.line, column: finding.column };
      expect(place, finding.path).toEqual({ line: 4, column: 15 });
    }
  });
});
