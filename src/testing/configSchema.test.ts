// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../engine/config.js";
import { rules } from "../engine/rules/index.js";

const PACKAGE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

interface Schema {
  readonly properties: Record<string, SchemaNode>;
  readonly additionalProperties: boolean;
}
interface SchemaNode {
  readonly properties?: Record<string, SchemaNode>;
  readonly items?: SchemaNode;
  readonly required?: readonly string[];
  readonly enum?: readonly string[];
  readonly additionalProperties?: boolean;
}

const schema = JSON.parse(
  readFileSync(path.join(PACKAGE, "config.schema.json"), "utf8"),
) as Schema;

describe("config.schema.json", () => {
  it("lists exactly the keys the command accepts", () => {
    expect(Object.keys(schema.properties).sort()).toEqual([
      "$schema",
      "ignores",
      "overrides",
      "regions",
      "rules",
    ]);
    expect(schema.additionalProperties).toBe(false);
    const override = schema.properties.overrides?.items;
    expect(Object.keys(override?.properties ?? {}).sort()).toEqual([
      "files",
      "regions",
      "rules",
    ]);
    expect(override?.required).toEqual(["files"]);
  });

  it("offers every rule id, and only the rule ids, with the settings the command accepts", () => {
    const ids = rules.map((rule) => rule.id).sort();
    for (const node of [
      schema.properties.rules,
      schema.properties.overrides?.items?.properties?.rules,
    ]) {
      expect(Object.keys(node?.properties ?? {}).sort()).toEqual(ids);
      expect(node?.additionalProperties).toBe(false);
      for (const setting of Object.values(node?.properties ?? {})) {
        expect(setting.enum).toEqual(["off", "error", "warning", "info"]);
      }
    }
  });

  it("describes a configuration the command accepts, for every rule", () => {
    const everyRule = Object.fromEntries(
      rules.map((rule) => [rule.id, "info"]),
    );
    expect(() => parseConfig({ rules: everyRule }, "test")).not.toThrow();
  });
});
