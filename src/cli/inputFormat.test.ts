// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCli } from "../testing/runCli.js";

const RS = "\u001e";
const clockwise = {
  type: "Feature",
  properties: null,
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
        [0, 0],
      ],
    ],
  },
};
const point = {
  type: "Feature",
  properties: null,
  geometry: { type: "Point", coordinates: [18.4, -33.9] },
};
/** Where the winding-order finding is on the third line of `LINES`: the ring, after `"coordinates":[`. */
const RING_COLUMN = JSON.stringify(clockwise).indexOf("[[[") + 2;
const LINES = `${JSON.stringify(point)}\n\n${JSON.stringify(clockwise)}\n`;
const COLLECTION = JSON.stringify(
  { type: "FeatureCollection", features: [point, clockwise] },
  null,
  2,
);

describe("choosing how to read the input", () => {
  let dir: string;
  const run = (args: string[], stdin = "") => runCli(args, dir, stdin);

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "geolint-input-format-"));
    for (const name of ["a.ndjson", "b.geojsonl", "C.NDJSON", "plain.txt"]) {
      writeFileSync(path.join(dir, name), LINES);
    }
    writeFileSync(
      path.join(dir, "seq.geojsons"),
      `${RS}${JSON.stringify(point)}\n${RS}${JSON.stringify(clockwise, null, 1)}\n`,
    );
    writeFileSync(path.join(dir, "collection.geojson"), COLLECTION);
    writeFileSync(path.join(dir, "wrong.ndjson"), COLLECTION);
    writeFileSync(path.join(dir, "lines.geojson"), LINES);
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it.each(["a.ndjson", "b.geojsonl", "C.NDJSON"])(
    "reads %s as newline-delimited and gives the line of the finding",
    async (name) => {
      const result = await run(["--no-color", "--no-config", name]);
      expect(result.code).toBe(1);
      expect(result.out).toContain(`${name}:3:${RING_COLUMN}: `);
      expect(result.out).toContain("winding-order");
    },
  );

  it("reads .geojsons as a text sequence", async () => {
    const result = await run(["--no-color", "--no-config", "seq.geojsons"]);
    expect(result.code).toBe(1);
    expect(result.out).toContain("seq.geojsons:8:4: ");
  });

  it("gives the same findings as the equivalent collection", async () => {
    const findingsOf = async (file: string) => {
      const result = await run(["--format", "json", "--no-config", file]);
      const parsed = JSON.parse(result.out) as {
        files: {
          findings: { ruleId: string; path: string; message: string }[];
        }[];
      };
      return parsed.files[0]?.findings.map((finding) => ({
        ruleId: finding.ruleId,
        path: finding.path,
        message: finding.message,
      }));
    };
    const expected = await findingsOf("collection.geojson");
    expect(expected?.length).toBeGreaterThan(0);
    expect(await findingsOf("a.ndjson")).toEqual(expected);
  });

  it("reads standard input as newline-delimited with --input-format", async () => {
    const result = await run(
      ["--no-color", "--no-config", "--input-format", "ndjson", "-"],
      LINES,
    );
    expect(result.code).toBe(1);
    expect(result.out).toContain("/features/1/geometry/coordinates/0");
  });

  it("lets --input-format override the extension", async () => {
    const result = await run([
      "--no-color",
      "--no-config",
      "--jobs",
      "1",
      "--input-format",
      "ndjson",
      "lines.geojson",
      "plain.txt",
    ]);
    expect(result.code).toBe(1);
    expect(result.err).toBe("");
    expect(result.out).toContain(`lines.geojson:3:${RING_COLUMN}: `);
    expect(result.out).toContain(`plain.txt:3:${RING_COLUMN}: `);
  });

  it("refuses an input format it does not know", async () => {
    const result = await run(["--input-format", "csv", "a.ndjson"]);
    expect(result.code).toBe(3);
    expect(result.err).toContain(
      "Unknown input format csv. Use one of: geojson, ndjson, geojson-seq.",
    );
  });

  it("reports a collection with an NDJSON name as one input error, not a flood of findings", async () => {
    const result = await run(["--no-color", "--no-config", "wrong.ndjson"]);
    expect(result.code).toBe(3);
    expect(result.out).toContain("invalid-input");
    expect(result.out).toContain("Invalid JSON in line 1.");
    expect(result.out).not.toContain("structure");
  });

  it("points a newline-delimited file read as GeoJSON at the right extension", async () => {
    const result = await run(["--no-color", "--no-config", "lines.geojson"]);
    expect(result.code).toBe(3);
    expect(result.out).toContain("name the file .ndjson or .geojsonl");
  });

  describe("--fix and --write", () => {
    it("write a repaired copy of a newline-delimited file, leave the original as it was, and lint the copy", async () => {
      const result = await run([
        "--no-color",
        "--no-config",
        "--fix",
        "a.ndjson",
      ]);
      expect(result.err).toContain(
        "a.ndjson: wrote a.fixed.ndjson (1 of 2 features changed)",
      );
      expect(readFileSync(path.join(dir, "a.ndjson"), "utf8")).toBe(LINES);
      const copy = readFileSync(path.join(dir, "a.fixed.ndjson"), "utf8");
      const [first, blank, third] = copy.split("\n");
      expect([first, blank]).toEqual([JSON.stringify(point), ""]);
      expect(third).not.toBe(JSON.stringify(clockwise));
      expect(result.code).toBe(0);
    });

    it("name the copy for the chosen format when the file name does not say it", async () => {
      const result = await run([
        "--no-color",
        "--no-config",
        "--fix",
        "--input-format",
        "ndjson",
        "plain.txt",
      ]);
      expect(result.err).toContain("plain.txt: wrote plain.fixed.ndjson");
      expect(existsSync(path.join(dir, "plain.fixed.ndjson"))).toBe(true);
      expect(result.code).toBe(0);
    });

    it("then leave the copy out of a directory search", async () => {
      const result = await run([
        "--no-color",
        "--no-config",
        "--jobs",
        "1",
        ".",
      ]);
      expect(result.out).not.toContain("a.fixed.ndjson");
      expect(result.out).toContain("a.ndjson");
    });

    it("repair a text sequence in place with --write", async () => {
      const file = path.join(dir, "write.geojsons");
      const original = `${RS}${JSON.stringify(point)}\n${RS}${JSON.stringify(clockwise, null, 1)}\n`;
      writeFileSync(file, original);
      const result = await run([
        "--no-color",
        "--no-config",
        "--write",
        "write.geojsons",
      ]);
      expect(result.code).toBe(0);
      const text = readFileSync(file, "utf8");
      expect(text).not.toBe(original);
      expect(text.startsWith(`${RS}${JSON.stringify(point)}\n${RS}`)).toBe(
        true,
      );
      expect(
        (await run(["--no-color", "--no-config", "write.geojsons"])).out,
      ).not.toContain("winding-order");
    });
  });
});
