// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCli } from "../testing/runCli.js";

const feature = (geometry: unknown) => ({
  type: "Feature",
  properties: {},
  geometry,
});
const collection = (...features: unknown[]) =>
  JSON.stringify({ type: "FeatureCollection", features });
/** A ring that runs clockwise: one winding-order warning. */
const CLOCKWISE = collection(
  feature({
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
  }),
);
/** Cape Town: inside South Africa, outside France. */
const CAPE_TOWN = collection(
  feature({ type: "Point", coordinates: [18.4, -33.9] }),
);

describe("the configuration file in the command", () => {
  let root: string;
  const at = (...parts: string[]) => path.join(root, ...parts);
  const write = (name: string, text: string) => {
    mkdirSync(path.dirname(at(name)), { recursive: true });
    writeFileSync(at(name), text);
  };
  const json = (value: unknown) => JSON.stringify(value);
  const run = (args: string[], folder = "", stdin = "") =>
    runCli(args, at(folder), stdin);

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), "geolint-cli-config-"));
    // rules: a configuration that lowers a rule to info.
    write(
      "quiet/geolint.config.json",
      json({ rules: { "winding-order": "info" } }),
    );
    write("quiet/ring.geojson", CLOCKWISE);
    write("quiet/sub/ring.geojson", CLOCKWISE);
    // rules: a configuration that raises a rule to an error, and one that turns it off.
    write(
      "strict/geolint.config.json",
      json({ rules: { "winding-order": "error" } }),
    );
    write("strict/ring.geojson", CLOCKWISE);
    write(
      "off/geolint.config.json",
      json({ rules: { "winding-order": "off" } }),
    );
    write("off/ring.geojson", CLOCKWISE);
    // an override that sets rules only, for one folder.
    write(
      "folder-rules/geolint.config.json",
      json({
        overrides: [
          { files: ["lenient/**"], rules: { "winding-order": "off" } },
        ],
      }),
    );
    write("folder-rules/lenient/ring.geojson", CLOCKWISE);
    write("folder-rules/strict/ring.geojson", CLOCKWISE);
    // ignores.
    write(
      "skip/geolint.config.json",
      json({ ignores: ["generated/**"], rules: {} }),
    );
    write("skip/generated/ring.geojson", CLOCKWISE);
    write("skip/keep/ring.geojson", CLOCKWISE);
    // regions, with an override for one folder.
    write(
      "regions/geolint.config.json",
      json({
        regions: ["ZA"],
        overrides: [{ files: ["fr/**"], regions: ["FR"] }],
      }),
    );
    write("regions/za/town.geojson", CAPE_TOWN);
    write("regions/fr/town.geojson", CAPE_TOWN);
    write("bad-region/geolint.config.json", json({ regions: ["QQ"] }));
    write("bad-region/ring.geojson", CLOCKWISE);
    // files that make the configuration itself fail.
    write("broken/geolint.config.json", "{ nope");
    write("broken/ring.geojson", CLOCKWISE);
    write("typo/geolint.config.json", json({ rule: {} }));
    write("typo/ring.geojson", CLOCKWISE);
    // a configuration somewhere else, named with --config.
    write("elsewhere.json", json({ rules: { "winding-order": "off" } }));
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe("rules", () => {
    it("gives a rule the severity set for it, and the exit code follows", async () => {
      const quiet = await run(["ring.geojson"], "quiet");
      expect(quiet.out).toContain("ring.geojson:1:119: info winding-order");
      expect(quiet.code).toBe(0);
      const strict = await run(["ring.geojson"], "strict");
      expect(strict.out).toContain("ring.geojson:1:119: error winding-order");
      expect(strict.code).toBe(2);
    });

    it("applies an override that sets rules only to the files it names", async () => {
      const lenient = await run(["lenient/ring.geojson"], "folder-rules");
      expect(lenient.out).not.toContain("winding-order");
      const strict = await run(["strict/ring.geojson"], "folder-rules");
      expect(strict.out).toContain("winding-order");
    });

    it("turns a rule off", async () => {
      const result = await run(["ring.geojson"], "off");
      expect(result.out).not.toContain("winding-order");
      expect(result.code).toBe(0);
    });

    it("is found from a folder below it", async () => {
      const result = await run(["ring.geojson"], "quiet/sub");
      expect(result.out).toContain("info winding-order");
    });

    it("lets --ignore turn off a rule the file raised", async () => {
      const result = await run(
        ["--ignore", "winding-order", "ring.geojson"],
        "strict",
      );
      expect(result.out).not.toContain("winding-order");
      expect(result.code).toBe(0);
    });

    it("applies to standard input", async () => {
      const result = await run(["-"], "strict", CLOCKWISE);
      expect(result.out).toContain("<stdin>: error winding-order");
    });
  });

  describe("choosing the file", () => {
    it("is not read with --no-config", async () => {
      const result = await run(["--no-config", "ring.geojson"], "off");
      expect(result.out).toContain("warning winding-order");
    });

    it("can be named with --config, whatever the folder", async () => {
      const result = await run(
        ["--config", at("elsewhere.json"), "ring.geojson"],
        "strict",
      );
      expect(result.out).not.toContain("winding-order");
    });

    it("refuses --config together with --no-config", async () => {
      const result = await run(
        ["--config", at("elsewhere.json"), "--no-config", "ring.geojson"],
        "off",
      );
      expect(result.code).toBe(3);
      expect(result.err).toContain("cannot be used together");
    });

    it("is a usage error when the named file is missing", async () => {
      const result = await run(
        ["--config", "nothing.json", "ring.geojson"],
        "off",
      );
      expect(result.code).toBe(3);
      expect(result.err).toMatch(
        /Config file .*nothing\.json could not be read/,
      );
    });
  });

  describe("mistakes in the file", () => {
    it("names the file when it is not JSON", async () => {
      const result = await run(["ring.geojson"], "broken");
      expect(result.code).toBe(3);
      expect(result.err).toContain("geolint.config.json: not valid JSON");
    });

    it("names the key when it is not a key geolint knows", async () => {
      const result = await run(["ring.geojson"], "typo");
      expect(result.code).toBe(3);
      expect(result.err).toContain('unknown key "rule"');
    });

    it("refuses a region there is no outline for", async () => {
      const result = await run(["ring.geojson"], "bad-region");
      expect(result.code).toBe(3);
      expect(result.err).toContain("No outline for region QQ");
    });
  });

  describe("ignores", () => {
    it("leaves out files found through a directory, without a note", async () => {
      const result = await run(["."], "skip");
      expect(result.out.replaceAll("\\", "/")).toContain("keep/ring.geojson");
      expect(result.out).not.toContain("generated");
      expect(result.err).toBe("");
    });

    it("skips a file named on the command line, with a note", async () => {
      const result = await run(["generated/ring.geojson"], "skip");
      expect(result.out).toContain("0 errors, 0 warnings, 0 info in 0 files.");
      expect(result.err).toContain(
        'geolint: skipping generated/ring.geojson: it matches "ignores" in',
      );
      expect(result.code).toBe(0);
    });
  });

  describe("regions", () => {
    it("uses the regions of the file, and the override for a folder", async () => {
      const za = await run(["za/town.geojson"], "regions");
      expect(za.out).not.toContain("region-mismatch");
      const fr = await run(["fr/town.geojson"], "regions");
      expect(fr.out).toContain("region-mismatch");
    });

    it("lets --region replace them for every file", async () => {
      const result = await run(
        ["--region", "FR", "za/town.geojson"],
        "regions",
      );
      expect(result.out).toContain("region-mismatch");
      const other = await run(["--region", "ZA", "fr/town.geojson"], "regions");
      expect(other.out).not.toContain("region-mismatch");
    });
  });
});
