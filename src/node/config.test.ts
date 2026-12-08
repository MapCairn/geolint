// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseConfig } from "../engine/config.js";
import { LintUsageError } from "../engine/lint.js";
import {
  CONFIG_FILE,
  createResolver,
  findConfigFile,
  loadConfig,
} from "./config.js";

describe("the configuration file", () => {
  let root: string;
  const at = (...parts: string[]) => path.join(root, ...parts);
  const write = (name: string, text: string) => {
    mkdirSync(path.dirname(at(name)), { recursive: true });
    writeFileSync(at(name), text);
  };

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), "geolint-config-"));
    write(`project/${CONFIG_FILE}`, '{ "regions": ["ZA"] }');
    write("project/src/deep/data.geojson", "{}");
    write("bare/data.geojson", "{}");
    write("invalid/geolint.config.json", "{ nope");
    write("wrong/geolint.config.json", '{ "region": [] }');
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe("findConfigFile", () => {
    it("finds the file in the folder and in a parent", async () => {
      const expected = at("project", CONFIG_FILE);
      expect(await findConfigFile(at("project"))).toBe(expected);
      expect(await findConfigFile(at("project", "src", "deep"))).toBe(expected);
    });

    it("gives undefined when no folder above has one", async () => {
      expect(await findConfigFile(at("bare"))).toBeUndefined();
    });
  });

  describe("loadConfig", () => {
    it("reads and checks the file", async () => {
      expect(await loadConfig(at("project", CONFIG_FILE))).toEqual({
        regions: ["ZA"],
      });
    });

    it("says when the file is not there or is not a file", async () => {
      await expect(loadConfig(at("nothing.json"))).rejects.toThrow(
        /Config file .*nothing\.json could not be read/,
      );
      await expect(loadConfig(at("project"))).rejects.toThrow(
        /could not be read/,
      );
    });

    it("does not call a failure that is not about the file a problem with it", async () => {
      await expect(loadConfig("not\0allowed")).rejects.not.toBeInstanceOf(
        LintUsageError,
      );
    });

    it("names the file when it is not JSON or not a configuration", async () => {
      const invalid = at("invalid", CONFIG_FILE);
      await expect(loadConfig(invalid)).rejects.toThrow(LintUsageError);
      await expect(loadConfig(invalid)).rejects.toThrow(invalid);
      await expect(loadConfig(invalid)).rejects.toThrow(/not valid JSON/);
      await expect(loadConfig(at("wrong", CONFIG_FILE))).rejects.toThrow(
        /unknown key "region"/,
      );
    });
  });

  describe("createResolver", () => {
    const config = parseConfig(
      {
        regions: ["ZA"],
        ignores: ["build/**", "**/*.tmp.geojson"],
        rules: { precision: "off" },
        overrides: [
          { files: ["fr/**"], regions: ["FR"] },
          { files: ["fr/old/**"], rules: { precision: "info" } },
        ],
      },
      CONFIG_FILE,
    );
    let resolver: ReturnType<typeof createResolver>;
    beforeAll(() => {
      resolver = createResolver(config, at("project"));
    });
    const inProject = (...parts: string[]) => at("project", ...parts);

    it("ignores the files that match an ignore glob", () => {
      expect(resolver.ignored(inProject("build", "x.geojson"))).toBe(true);
      expect(resolver.ignored(inProject("a", "b.tmp.geojson"))).toBe(true);
      expect(resolver.ignored(inProject("src", "x.geojson"))).toBe(false);
    });

    it("never matches a file outside the folder of the configuration", () => {
      expect(resolver.ignored(at("elsewhere", "build", "x.geojson"))).toBe(
        false,
      );
      expect(resolver.optionsFor(at("fr", "x.geojson")).regions).toEqual([
        "ZA",
      ]);
    });

    it("treats a folder whose name starts with two dots as inside the folder of the configuration", () => {
      const named = createResolver(
        { ignores: ["..cache/*.geojson"] },
        at("project"),
      );
      expect(named.ignored(at("project", "..cache", "x.geojson"))).toBe(true);
    });

    it("does not let `**` match a folder whose name starts with a dot", () => {
      const all = createResolver({ ignores: ["**/*.geojson"] }, at("project"));
      expect(all.ignored(at("project", ".hidden", "x.geojson"))).toBe(false);
      expect(all.ignored(at("project", "shown", "x.geojson"))).toBe(true);
    });

    it("gives the top level to a file no override matches", () => {
      expect(resolver.optionsFor(inProject("src", "x.geojson"))).toEqual({
        regions: ["ZA"],
        ignore: ["precision"],
        severity: {},
      });
    });

    it("applies each matching override in order", () => {
      expect(resolver.optionsFor(inProject("fr", "x.geojson")).regions).toEqual(
        ["FR"],
      );
      expect(resolver.optionsFor(inProject("fr", "old", "x.geojson"))).toEqual({
        regions: ["FR"],
        ignore: [],
        severity: { precision: "info" },
      });
    });

    it("gives the top level for a standard input", () => {
      expect(resolver.optionsFor(undefined).regions).toEqual(["ZA"]);
    });
  });
});
