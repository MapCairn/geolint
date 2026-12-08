# 0003: A configuration file, and the options the command lacks

Status: done. Tracking issue: [#94](https://github.com/MapCairn/geolint/issues/94).

## Goal

A repository can say once, in `geolint.config.json`, which countries its data belongs to (per directory if they differ), which rules are off and which are raised or lowered in severity, and which files to skip. The command finds the file itself, so CI, the pre-commit hook and a person's shell all lint the same way. Alongside it the command gains the options people reach for first: `--version`, a directory as an input, `--fail-on`, colour, a GitHub annotations format and a JSON rule list. It runs on Node 22 as well as Node 24.

## Ground rules

- `src/engine` stays free of Node built-ins. Reading the file and matching paths are in `src/node`; checking its contents is a pure function in `src/engine`.
- No new dependency. The file is JSON, read with `JSON.parse`. A JavaScript or TypeScript config is rejected: it would run repository code during a lint.
- Command-line options win over the file, and an unknown key or rule id in the file is an error, so a typo is never silently ignored.
- A change to the JSON output shape is a change to the public format, so none is made here. New formats and options are additions.
- `--fix` keeps its promise: the original is never changed. An in-place `--fix` and line numbers in findings are not part of this plan; they followed as `--write` ([#98](https://github.com/MapCairn/geolint/issues/98)) and in plan 0004.

## Design

### The file

`geolint.config.json`, found by walking up from the working directory to the first match. `--config <path>` names one instead and `--no-config` reads none. One file is used for the whole run. Every glob is relative to the folder that holds the file.

```json
{
  "$schema": "./node_modules/@mapcairn/geolint/config.schema.json",
  "regions": ["ZA"],
  "ignores": ["build/**"],
  "rules": { "precision": "off", "null-island": "error" },
  "overrides": [
    { "files": ["fr/**"], "regions": ["FR"], "rules": { "coordinate-order": "off" } }
  ]
}
```

- `regions`: the same codes as `--region`.
- `ignores`: globs of files not to lint. A file named on the command line that matches is skipped with a note on standard error.
- `rules`: a rule id to `off`, `error`, `warning` or `info`. A severity replaces the severity of every finding of that rule, and the exit code follows it. `off` is the same as `--ignore`.
- `overrides`: each has `files` (globs) and may set `regions` and `rules`. They apply in order to a file they match: `regions` replaces, `rules` merges key by key.
- `$schema` is allowed so an editor can complete the file. `config.schema.json` is published with the package, and a test keeps its rule ids equal to the registry.

Precedence, last wins: the built-in defaults, the file's top level, the matching overrides in order, then the command line (`--region` replaces the regions of every file; `--ignore` turns a rule off).

### Engine

`src/engine/config.ts`: `Config` types, `parseConfig(value, source)` (validates and throws `LintUsageError` naming the key), and `resolveFileOptions(config, overrides)` returning the `regions`, the rule ids that are off and the severity map for one file. `LintOptions` gains `severity`, applied to a rule's findings after it runs, so rules do not change. `exitCodeFor` takes an optional `failOn`.

### Node

`src/node/config.ts`: `findConfigFile`, `loadConfig` (read, `JSON.parse`, `parseConfig`, a message that names the file) and `createResolver(config, dir)`, which answers `ignored(path)` and `optionsFor(path)` with `path.posix.matchesGlob` on the path relative to the file's folder. It does not walk the tree: a pattern is tested against the files the run already has. A path outside the folder matches no glob. `FileTask` carries the resolved `regions`, `ignore` and `severity`, which are plain data, so they cross to a worker thread.

### Options and formats

- `--version`, `-v`, `-h`.
- A directory input expands to every `*.geojson` under it, sorted, leaving out `node_modules`, folders that start with a dot and `*.fixed.geojson` copies. An empty directory is a `NoMatchError`. `.json` is not read, because a directory holds `package.json` and other files that are not GeoJSON.
- `--fail-on <error|warning>`: with `error`, a run with only warnings exits 0. The default is `warning`, today's behaviour. An unreadable input is always 3.
- `--color`, `--no-color`; by default colour on a terminal, off when `NO_COLOR` is set, on when `FORCE_COLOR` is set. Only the severity word is coloured; the line layout is unchanged.
- `--format github`: one workflow command per finding (`::error file=...,title=rule::message`), with `info` as `notice`. Findings had no line numbers when this was written, so an annotation sat on the file and the message carried the JSON pointer; plan 0004 added the line.
- `--rules --format json`: the rules as a JSON array.

The library exports `parseConfig` and the `Config` types, `loadConfig` from `/node`, `formatGithub` and `githubReportPieces`. The glob matching, the per-file option merge and the file discovery stay internal to the command: each export is a commitment after 1.0.

- A hint when the input is newline-delimited JSON: the error after the first value says so.

### Node 22

`engines` becomes `node >=22.20`: `path.matchesGlob` is stable from 22.20. `.node-version` stays 24. CI gains a job that runs the tests, build and smoke test on Node 22; `build` stays the required check. The code uses nothing from Node 24 today (the whole test suite passes on 22.23).

### Rejected

- A `package.json` key, YAML, a JavaScript config: more surface, more dependencies or code execution, for no use anyone has asked for.
- A config file for each directory (nearest wins). It needs each worker task to carry its own resolved options and a lookup for each file; `overrides` covers the case, and nesting can be added later.
- Expanding the config's globs over the file tree. It walks `node_modules`; matching the files the run already has costs nothing.
- `--explain <rule>`: the rule has a one-line summary only, which `--rules` prints already.

## Tests

- `parseConfig`: each valid shape; each key rejected with a message naming it (unknown key, unknown rule id, a bad severity, `files` missing or empty, a non-string region, a non-object).
- `resolveFileOptions`: override order, `regions` replacing, `rules` merging, `off` becoming ignored.
- Severity: a rule set to `info` stops changing the exit code; set to `error` it exits 2; `off` removes it.
- `findConfigFile` from a nested folder, none found, `--config` missing file, invalid JSON naming the file.
- The command with a config and a different one in `overrides`, `--region` winning, `--no-config`, `ignores` with a named file giving a note.
- Each option and format, one failing test first: version, a directory, `--fail-on`, colour (no escape codes when off; the same text with the codes removed when on), the GitHub escaping of `%`, newline, `:` and `,`, `--rules --format json`, the NDJSON hint.
- The schema file lists exactly the registry's rule ids; the surface test lists the new exports.

## Order of work

1. Node 22: `engines`, the CI job, the documents that say Node 24.
2. The small options: `--version`, `-v`, `-h`, a directory input, the NDJSON hint, `--fail-on`, `--rules --format json`. Files: `src/cli/main.ts`, `src/node/files.ts`, `src/engine/report.ts`, `src/engine/reader/jsonSplitter.ts`.
3. Colour and `--format github`. Files: `src/engine/report.ts`, a new `src/engine/github.ts`, `src/cli`.
4. The configuration file. Files: `src/engine/config.ts`, `src/engine/lint.ts`, `src/node/config.ts`, `src/node/lintFile.ts`, `src/cli/main.ts`, `config.schema.json`, `package.json`.
5. README and the plan's status.

## Documents to update

`README.md` (options table, a "Configuration" section, a CI recipe, the Node version, the library's new exports), `AGENTS.md`, `.github/CONTRIBUTING.md` and the two skills that name the Node version. `CHANGELOG.md` is written in the Release pull request, and the bug template's Node version is only an example. `ATTRIBUTIONS.md` and `NOTICE` do not change: no dependency or dataset is added.

## Risks

- A severity override hides a real problem. It is the user's setting, it is explicit in the file, and `off` was already possible with `--ignore`.
- Glob semantics differ between systems. Patterns are matched as POSIX paths relative to the config folder on every system, and the tests run on Windows and macOS in CI.
- A hot path: resolving options for each file. It is a few glob tests for each file, against reading the file.

## Decided and open

Decided on 2026-12-08, at the request of the person asking for the work: JSON only; one file for the run; the Node floor 22.20.

Open, with a recommendation:

- An in-place `--fix` (`--write`). The README and ROADMAP say the original is never changed; recommend leaving it to the maintainer. Done afterwards as `--write` ([#98](https://github.com/MapCairn/geolint/issues/98)), with the README and ROADMAP wording changed to match.
- Line numbers in findings, for editors and annotations that need them. Recommend a plan of its own: it needs a way to turn a JSON pointer into a byte offset without giving up streaming. Done afterwards in plan 0004 ([#96](https://github.com/MapCairn/geolint/issues/96)).
