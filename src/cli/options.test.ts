// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rules } from "../engine/rules/index.js";
import { VERSION } from "../engine/version.js";
import { runCli } from "../testing/runCli.js";

const feature = (geometry: unknown) => ({
  type: "Feature",
  properties: {},
  geometry,
});
const collection = (...features: unknown[]) =>
  JSON.stringify({ type: "FeatureCollection", features });
const RING = [
  [0, 0],
  [0, 1],
  [1, 1],
  [1, 0],
  [0, 0],
];
/** Clockwise: a warning only. */
const CLOCKWISE = collection(feature({ type: "Polygon", coordinates: [RING] }));
const BOWTIE_FEATURE = feature({
  type: "Polygon",
  coordinates: [
    [
      [0.5, 0.5],
      [1.5, 1.5],
      [1.5, 0.5],
      [0.5, 1.5],
      [0.5, 0.5],
    ],
  ],
});
const BOWTIE = collection(BOWTIE_FEATURE);
const LINE = `${JSON.stringify(BOWTIE_FEATURE)}\n`;

describe("more command options", () => {
  let dir: string;
  const run = (args: string[], stdin = "") => runCli(args, dir, stdin);
  const write = (name: string, text: string) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  };

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "geolint-options-"));
    write("clockwise.geojson", CLOCKWISE);
    write("bowtie.geojson", BOWTIE);
    write("tree/b.geojson", BOWTIE);
    write("tree/a.geojson", BOWTIE);
    write("tree/deep/c.geojson", BOWTIE);
    write("tree/notes.json", "not geojson");
    write("tree/lines.ndjson", LINE);
    write("tree/more.GEOJSONL", LINE);
    write("tree/deep/seq.geojsons", `\u001e${LINE}`);
    write("tree/a.fixed.geojson", BOWTIE);
    write("tree/node_modules/pkg/d.geojson", BOWTIE);
    write("tree/.hidden/e.geojson", BOWTIE);
    write("empty/readme.txt", "nothing here");
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  describe("--version and -h", () => {
    it("prints the version and exits 0", async () => {
      for (const flag of ["--version", "-v"]) {
        const result = await run([flag]);
        expect(result).toEqual({ code: 0, out: `${VERSION}\n`, err: "" });
      }
    });

    it("prints the help for -h", async () => {
      const result = await run(["-h"]);
      expect(result.code).toBe(0);
      expect(result.out).toContain("Usage: geolint");
    });
  });

  describe("a directory as an input", () => {
    it("lints every GeoJSON and line-based file under it in name order, and nothing else", async () => {
      const result = await run(["--jobs", "1", "tree"]);
      const files = result.out
        .split("\n")
        .filter((line) => line.includes("self-intersection"))
        .map((line) => line.split(":")[0]?.replaceAll("\\", "/"));
      expect(files).toEqual([
        "tree/a.geojson",
        "tree/b.geojson",
        "tree/deep/c.geojson",
        "tree/deep/seq.geojsons",
        "tree/lines.ndjson",
        "tree/more.GEOJSONL",
      ]);
      expect(result.code).toBe(2);
    });

    it("says so when it holds no file it reads", async () => {
      const result = await run(["empty"]);
      expect(result.code).toBe(3);
      expect(result.err).toContain("No GeoJSON file in empty");
    });
  });

  describe("newline-delimited JSON", () => {
    it("says what the input looks like", async () => {
      const line = JSON.stringify(feature(null));
      const result = await run(["-"], `${line}\n${line}\n`);
      expect(result.code).toBe(3);
      expect(result.out).toContain("newline-delimited JSON");
    });

    it("does not say it for other trailing text", async () => {
      const result = await run(["-"], `${collection()} {}`);
      expect(result.out).toContain("after the end of the root value");
      expect(result.out).not.toContain("newline-delimited");
    });
  });

  describe("--fail-on", () => {
    it("exits 0 for warnings only when told to fail on errors", async () => {
      expect((await run(["clockwise.geojson"])).code).toBe(1);
      expect(
        (await run(["--fail-on", "error", "clockwise.geojson"])).code,
      ).toBe(0);
    });

    it("still exits 2 for an error, and 1 for warnings with --fail-on warning", async () => {
      expect((await run(["--fail-on", "error", "bowtie.geojson"])).code).toBe(
        2,
      );
      expect(
        (await run(["--fail-on", "warning", "clockwise.geojson"])).code,
      ).toBe(1);
    });

    it("keeps 3 for an unreadable input", async () => {
      const result = await run(["--fail-on", "error", "missing.geojson"]);
      expect(result.code).toBe(3);
    });

    it("refuses another value", async () => {
      const result = await run(["--fail-on", "info", "clockwise.geojson"]);
      expect(result.code).toBe(3);
      expect(result.err).toContain("Unknown --fail-on value info");
    });
  });

  describe("--rules --format json", () => {
    it("lists every rule with its facts", async () => {
      const result = await run(["--rules", "--format", "json"]);
      const listed = JSON.parse(result.out) as { id: string }[];
      expect(listed.map((rule) => rule.id)).toEqual(rules.map((r) => r.id));
      expect(listed[0]).toEqual({
        id: rules[0]?.id,
        severity: rules[0]?.severity,
        confidence: rules[0]?.confidence,
        summary: rules[0]?.summary,
        fixable: rules[0]?.fixable,
        needsRegion: rules[0]?.needsRegion,
      });
    });

    it("refuses a format that cannot list rules", async () => {
      const result = await run(["--rules", "--format", "sarif"]);
      expect(result.code).toBe(3);
      expect(result.err).toContain("--rules");
    });
  });

  describe("colour", () => {
    const ESC = String.fromCharCode(27);
    const colored = (args: string[], color?: boolean) =>
      runCli(args, dir, "", color === undefined ? {} : { color });

    it("follows the surroundings by default", async () => {
      expect((await colored(["clockwise.geojson"], true)).out).toContain(ESC);
      expect((await colored(["clockwise.geojson"], false)).out).not.toContain(
        ESC,
      );
      expect((await colored(["clockwise.geojson"])).out).not.toContain(ESC);
    });

    it("is forced on by --color and off by --no-color", async () => {
      expect(
        (await colored(["--color", "clockwise.geojson"], false)).out,
      ).toContain(ESC);
      expect(
        (await colored(["--no-color", "clockwise.geojson"], true)).out,
      ).not.toContain(ESC);
    });

    it("refuses --color together with --no-color", async () => {
      const result = await colored([
        "--color",
        "--no-color",
        "clockwise.geojson",
      ]);
      expect(result.code).toBe(3);
      expect(result.err).toContain("cannot be used together");
    });

    it("never colours JSON", async () => {
      const result = await colored(
        ["--color", "--format", "json", "clockwise.geojson"],
        true,
      );
      expect(result.out).not.toContain(ESC);
    });
  });

  describe("--format github", () => {
    it("writes workflow commands", async () => {
      const result = await run(["--format", "github", "clockwise.geojson"]);
      expect(result.code).toBe(1);
      expect(result.out).toMatch(
        /^::warning file=clockwise\.geojson,line=1,col=119,title=winding-order::/,
      );
    });
  });
});
