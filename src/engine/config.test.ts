// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import { parseConfig, resolveFileOptions } from "./config.js";
import { LintUsageError } from "./lint.js";
import { rules } from "./rules/index.js";

const SOURCE = "geolint.config.json";
const reject = (value: unknown) => () => parseConfig(value, SOURCE);

describe("parseConfig", () => {
  it("accepts an empty object and a full file", () => {
    expect(parseConfig({}, SOURCE)).toEqual({});
    const full = {
      $schema: "https://example.com/config.schema.json",
      regions: ["ZA"],
      ignores: ["build/**"],
      rules: { precision: "off", "null-island": "error" },
      overrides: [
        { files: ["fr/**"], regions: ["FR"], rules: { precision: "info" } },
      ],
    };
    expect(parseConfig(full, SOURCE)).toEqual({
      regions: ["ZA"],
      ignores: ["build/**"],
      rules: { precision: "off", "null-island": "error" },
      overrides: [
        { files: ["fr/**"], regions: ["FR"], rules: { precision: "info" } },
      ],
    });
  });

  it("names the file and the key in every message", () => {
    const cases: [unknown, string][] = [
      [[], "geolint.config.json: the file must hold a JSON object."],
      [null, "the file must hold a JSON object"],
      [{ region: ["ZA"] }, 'unknown key "region"'],
      [{ regions: "ZA" }, '"regions" must be an array of strings'],
      [{ regions: [1] }, '"regions" must be an array of strings'],
      [{ ignores: [""] }, '"ignores" must be an array of non-empty strings'],
      [{ rules: [] }, '"rules" must be an object'],
      [{ rules: { precison: "off" } }, '"rules.precison" is not a rule id'],
      [
        { rules: { precision: "loud" } },
        '"rules.precision" must be one of off, error, warning, info',
      ],
      [{ overrides: {} }, '"overrides" must be an array'],
      [{ overrides: [1] }, '"overrides[0]" must be an object'],
      [
        { overrides: [{ regions: ["ZA"] }] },
        '"overrides[0].files" must be an array of non-empty strings',
      ],
      [
        { overrides: [{ files: [] }] },
        '"overrides[0].files" must be an array of non-empty strings',
      ],
      [
        { overrides: [{ files: ["a"], ignores: [] }] },
        'unknown key "overrides[0].ignores"',
      ],
      [
        { overrides: [{ files: ["a"], rules: { nope: "off" } }] },
        '"overrides[0].rules.nope" is not a rule id',
      ],
    ];
    for (const [value, message] of cases) {
      expect(reject(value)).toThrow(LintUsageError);
      expect(reject(value)).toThrow(message);
      expect(reject(value)).toThrow(SOURCE);
    }
  });

  it("lists the rule ids it knows when one is wrong", () => {
    expect(reject({ rules: { nope: "off" } })).toThrow(rules[0]?.id as string);
  });
});

describe("resolveFileOptions", () => {
  const config = parseConfig(
    {
      regions: ["ZA"],
      rules: { precision: "off", "null-island": "error", structure: "info" },
      overrides: [
        { files: ["a"], regions: ["FR"], rules: { precision: "warning" } },
        { files: ["b"], rules: { "null-island": "off" } },
      ],
    },
    SOURCE,
  );

  it("uses the top level when no override matches", () => {
    expect(resolveFileOptions(config, [])).toEqual({
      regions: ["ZA"],
      ignore: ["precision"],
      severity: { "null-island": "error", structure: "info" },
    });
  });

  it("lets an override replace the regions and merge the rules, in order", () => {
    expect(resolveFileOptions(config, config.overrides ?? [])).toEqual({
      regions: ["FR"],
      ignore: ["null-island"],
      severity: { precision: "warning", structure: "info" },
    });
  });

  it("is empty for an empty config", () => {
    expect(resolveFileOptions({}, [])).toEqual({
      regions: [],
      ignore: [],
      severity: {},
    });
  });
});
