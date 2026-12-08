// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { LintUsageError } from "./lint.js";
import { rules } from "./rules/index.js";
import type { Severity } from "./types.js";

/** What a rule is set to in a configuration: off, or the severity its findings get. */
export type RuleSetting = "off" | Severity;

/** The values a rule can be set to, in the order messages list them. */
const RULE_SETTINGS: readonly RuleSetting[] = [
  "off",
  "error",
  "warning",
  "info",
];

/** Settings for the files that match one of its globs. */
export interface ConfigOverride {
  /** Globs, relative to the folder of the configuration file. */
  readonly files: readonly string[];
  readonly regions?: readonly string[];
  readonly rules?: Readonly<Record<string, RuleSetting>>;
}

/** The contents of `geolint.config.json`, checked. */
export interface Config {
  /** Countries the data should be in, as `--region` takes them. */
  readonly regions?: readonly string[];
  /** Globs of files to leave out, relative to the folder of the configuration file. */
  readonly ignores?: readonly string[];
  readonly rules?: Readonly<Record<string, RuleSetting>>;
  /** Applied in order to the files they match. */
  readonly overrides?: readonly ConfigOverride[];
}

/** The options for linting one file, from the configuration. */
export interface FileOptions {
  readonly regions: readonly string[];
  /** Rule ids that are off. */
  readonly ignore: readonly string[];
  /** The severity every finding of a rule gets, for rules that are not off. */
  readonly severity: Readonly<Record<string, Severity>>;
}

const TOP_LEVEL_KEYS = new Set([
  "$schema",
  "regions",
  "ignores",
  "rules",
  "overrides",
]);
const OVERRIDE_KEYS = new Set(["files", "regions", "rules"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStrings(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

/** Reads one configuration object, reporting the first mistake with the key it is in. */
class Parser {
  constructor(private readonly source: string) {}

  fail(message: string): never {
    throw new LintUsageError(`${this.source}: ${message}`);
  }

  record(value: unknown, where: string): Record<string, unknown> {
    if (!isRecord(value)) {
      this.fail(
        where === ""
          ? "the file must hold a JSON object."
          : `"${where}" must be an object.`,
      );
    }
    return value;
  }

  noUnknownKeys(
    value: Record<string, unknown>,
    known: ReadonlySet<string>,
    prefix: string,
  ): void {
    for (const key of Object.keys(value)) {
      if (!known.has(key)) {
        this.fail(`unknown key "${prefix}${key}".`);
      }
    }
  }

  strings(value: unknown, where: string): string[] {
    if (!isStrings(value)) {
      this.fail(`"${where}" must be an array of strings.`);
    }
    return value;
  }

  globs(value: unknown, where: string): string[] {
    if (!isStrings(value) || value.length === 0 || value.includes("")) {
      this.fail(`"${where}" must be an array of non-empty strings.`);
    }
    return value;
  }

  ruleSettings(value: unknown, where: string): Record<string, RuleSetting> {
    const entries = this.record(value, where);
    const known = rules.map((rule) => rule.id);
    const settings: Record<string, RuleSetting> = {};
    for (const [id, setting] of Object.entries(entries)) {
      if (!known.includes(id)) {
        this.fail(
          `"${where}.${id}" is not a rule id. Rules: ${known.join(", ")}.`,
        );
      }
      const chosen = RULE_SETTINGS.find((candidate) => candidate === setting);
      if (chosen === undefined) {
        this.fail(
          `"${where}.${id}" must be one of ${RULE_SETTINGS.join(", ")}.`,
        );
      }
      settings[id] = chosen;
    }
    return settings;
  }

  override(value: unknown, index: number): ConfigOverride {
    const where = `overrides[${index}]`;
    const entry = this.record(value, where);
    this.noUnknownKeys(entry, OVERRIDE_KEYS, `${where}.`);
    return {
      files: this.globs(entry.files, `${where}.files`),
      ...(entry.regions === undefined
        ? {}
        : { regions: this.strings(entry.regions, `${where}.regions`) }),
      ...(entry.rules === undefined
        ? {}
        : { rules: this.ruleSettings(entry.rules, `${where}.rules`) }),
    };
  }

  overrides(value: unknown): ConfigOverride[] {
    if (!Array.isArray(value)) {
      this.fail('"overrides" must be an array.');
    }
    return value.map((entry, index) => this.override(entry, index));
  }
}

/**
 * Checks a parsed configuration file and returns it, without the `$schema`
 * member. Throws a `LintUsageError` that starts with `source` (the file's name)
 * and names the key, for an unknown key or rule id, a wrong type, or a setting
 * that is not `off`, `error`, `warning` or `info`.
 */
export function parseConfig(value: unknown, source: string): Config {
  const parser = new Parser(source);
  const root = parser.record(value, "");
  parser.noUnknownKeys(root, TOP_LEVEL_KEYS, "");
  return {
    ...(root.regions === undefined
      ? {}
      : { regions: parser.strings(root.regions, "regions") }),
    ...(root.ignores === undefined
      ? {}
      : { ignores: parser.globs(root.ignores, "ignores") }),
    ...(root.rules === undefined
      ? {}
      : { rules: parser.ruleSettings(root.rules, "rules") }),
    ...(root.overrides === undefined
      ? {}
      : { overrides: parser.overrides(root.overrides) }),
  };
}

/**
 * The options for one file: the top level of the configuration, then each of the
 * overrides that match the file, in order. An override's `regions` replace the
 * regions so far and its `rules` are merged into the rules so far, key by key.
 */
export function resolveFileOptions(
  config: Config,
  matching: readonly ConfigOverride[],
): FileOptions {
  let regions = config.regions ?? [];
  const settings = new Map(Object.entries(config.rules ?? {}));
  for (const override of matching) {
    regions = override.regions ?? regions;
    for (const [id, setting] of Object.entries(override.rules ?? {})) {
      settings.set(id, setting);
    }
  }
  const ignore: string[] = [];
  const severity: Record<string, Severity> = {};
  for (const [id, setting] of settings) {
    if (setting === "off") {
      ignore.push(id);
    } else {
      severity[id] = setting;
    }
  }
  return { regions, ignore, severity };
}
