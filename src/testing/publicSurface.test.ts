// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as engine from "../index.js";
import * as node from "../node/index.js";

const PACKAGE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

interface Manifest {
  readonly exports: Record<string, unknown>;
  readonly bin: Record<string, string>;
  readonly publishConfig?: { readonly access?: string };
  readonly homepage?: string;
  readonly bugs?: { readonly url?: string };
  readonly funding?: { readonly type?: string; readonly url?: string };
  readonly repository?: { readonly url?: string };
  readonly keywords?: readonly string[];
}

const manifest = JSON.parse(
  readFileSync(path.join(PACKAGE, "package.json"), "utf8"),
) as Manifest;

/**
 * The runtime exports of each entry point. After 1.0.0 removing or renaming a
 * name here is a breaking change: a person has to edit this list on purpose.
 */
const ENGINE_EXPORTS = [
  "EXIT",
  "FixError",
  "LintUsageError",
  "VERSION",
  "activeRules",
  "buildContext",
  "compareFindings",
  "comparePaths",
  "createCountryIndex",
  "exitCodeFor",
  "fixBytes",
  "fixFeature",
  "formatGithub",
  "formatJson",
  "formatSarif",
  "formatText",
  "geoJsonReader",
  "geoJsonSequenceReader",
  "githubReportPieces",
  "jsonReportPieces",
  "lintBytes",
  "lintFeature",
  "lintText",
  "loadCountries",
  "ndjsonReader",
  "parseConfig",
  "rules",
  "sarifReportPieces",
  "summarise",
  "textReportPieces",
];

describe("the published package surface", () => {
  it("exports exactly the engine names listed above", () => {
    expect(Object.keys(engine).sort()).toEqual(ENGINE_EXPORTS);
  });

  it("exports only the Node helpers listed here", () => {
    expect(Object.keys(node).sort()).toEqual([
      "INPUT_FORMATS",
      "NoMatchError",
      "STDIN",
      "expandInputs",
      "fileChunks",
      "fixFile",
      "fixInPlace",
      "fixedPathFor",
      "isInputFormat",
      "lintFile",
      "loadConfig",
      "mapInThreads",
      "planFixInputs",
    ]);
  });

  it("exports the types its public signatures use", () => {
    // The annotations are the test: typecheck fails if one of these types is no longer exported.
    const place: engine.Place = { line: 1, column: 1 };
    const country: engine.CountryRecord = {
      code: "ZA",
      tolerance: 0,
      clearance: 0,
      polygons: [],
    };
    const format: node.InputFormat = "ndjson";
    expect([place.line, country.code, node.isInputFormat(format)]).toEqual([
      1,
      "ZA",
      true,
    ]);
  });

  it("offers the engine at the root, the helpers at ./node and the configuration schema, and nothing else", () => {
    expect(Object.keys(manifest.exports)).toEqual([
      ".",
      "./node",
      "./config.schema.json",
      "./package.json",
    ]);
  });

  it("names the command", () => {
    expect(Object.keys(manifest.bin)).toEqual(["geolint"]);
  });

  it("has the metadata npm shows and the access the scope needs", () => {
    expect(manifest.publishConfig?.access).toBe("public");
    expect(manifest.homepage).toBe(
      "https://github.com/MapCairn/geolint#readme",
    );
    expect(manifest.bugs?.url).toBe(
      "https://github.com/MapCairn/geolint/issues",
    );
    expect(manifest.funding).toEqual({
      type: "github",
      url: "https://github.com/sponsors/MapCairn",
    });
    expect(manifest.repository?.url).toBe(
      "git+https://github.com/MapCairn/geolint.git",
    );
    expect(manifest.keywords).toEqual(
      expect.arrayContaining(["geojson", "lint", "linter", "validation"]),
    );
  });
});
