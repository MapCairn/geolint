// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
/**
 * A read-only readiness report for the version in `package.json`, run before
 * and during a Release pull request:
 *
 *   pnpm run release:check
 *
 * It checks that `package.json`, `src/engine/version.ts` and the `CHANGELOG.md`
 * section agree, that the tag does not exist yet, what the tarball would hold
 * and its size, what the registry has, and, where `gh` can read it, the `npm`
 * environment's protection. It ends with what it leaves for a person. It does
 * not build (run `pnpm run build` first so the tarball lists `dist`), run the
 * tests or the lint (`pnpm run check` does), publish, tag or change anything.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isEntryPoint } from "../entryPoint.mjs";
import { parseView, runNpm, VIEW_FLAGS } from "./npm.mjs";
import { changelogSection, checkTarball } from "./verifyRelease.mjs";

/** The package a release publishes. */
const PACKAGE_NAME = "@mapcairn/geolint";

/** The GitHub environment the publish job waits on. */
const ENVIRONMENT = "npm";

/** Bytes in a kibibyte. */
const KIB = 1024;

/** What this report cannot decide or do. */
export const LEFT_FOR_YOU =
  "Left for you: lint, typecheck, tests, build, smoke test and pack:lint (`pnpm run check`); go or no-go on the version and the notes; the merge, the tag push and the approval of the `npm` deployment unless the request named them; first-release steps such as the trusted publisher and the ruleset (read them in GitHub).";

/**
 * @param {string} text The text of `src/engine/version.ts`.
 * @returns {string | undefined} The value of the exported `VERSION`.
 */
export function parseSourceVersion(text) {
  return /export const VERSION = "([^"]+)"/.exec(text)?.[1];
}

/**
 * @typedef {{ lines: string[], problems: string[] }} Report
 */

/**
 * @param {{ manifest: string, source: string | undefined, changelog: string }} input
 * @returns {Report}
 */
export function versionReport({ manifest, source, changelog }) {
  /** @type {Report} */
  const report = { lines: [], problems: [] };
  if (source === manifest) {
    report.lines.push(`package.json and src/engine/version.ts say ${manifest}`);
  } else {
    report.problems.push(
      source === undefined
        ? "src/engine/version.ts has no exported VERSION"
        : `src/engine/version.ts says ${source}, package.json says ${manifest}`,
    );
  }
  try {
    changelogSection(changelog, manifest);
    report.lines.push(`CHANGELOG.md has a section for ${manifest}`);
  } catch (error) {
    report.problems.push(
      error instanceof Error ? error.message : String(error),
    );
  }
  return report;
}

/**
 * @param {{ version: string, local: string, remote: string | null }} input `local` is what `git tag --list v<version>` printed, `remote` what `git ls-remote --tags origin v<version>` printed, null when it could not be read.
 * @returns {Report}
 */
export function tagReport({ version, local, remote }) {
  /** @type {Report} */
  const report = { lines: [], problems: [] };
  if (local.trim() !== "") {
    report.problems.push(`the tag v${version} already exists locally`);
  }
  if (remote === null) {
    report.lines.push("the remote tags could not be read");
  } else if (remote.trim() !== "") {
    report.problems.push(`the tag v${version} already exists on the remote`);
  }
  if (report.problems.length === 0 && remote !== null) {
    report.lines.push(`the tag v${version} does not exist yet`);
  }
  return report;
}

/**
 * @param {{ manifest: { name: string, version: string, private?: unknown }, files: string[], size: number, version: string }} input The files are paths without the tarball's `package/` folder.
 * @returns {Report}
 */
export function tarballReport({ manifest, files, size, version }) {
  /** @type {Report} */
  const report = { lines: [], problems: [] };
  if (!files.some((file) => file.startsWith("dist/"))) {
    report.problems.push(
      "the tarball holds no dist files: run pnpm run build first",
    );
    return report;
  }
  try {
    checkTarball(
      manifest,
      files.map((file) => `package/${file}`),
      version,
    );
    report.lines.push(
      `the tarball holds ${files.length} files, ${(size / KIB).toFixed(1)} KiB packed`,
    );
  } catch (error) {
    report.problems.push(
      error instanceof Error ? error.message : String(error),
    );
  }
  return report;
}

/**
 * @param {{ version: string, versions: string[] | null, latest: string | null }} input What the registry holds, null where it could not be read.
 * @returns {Report}
 */
export function registryReport({ version, versions, latest }) {
  if (versions === null) {
    return { lines: ["the registry could not be read"], problems: [] };
  }
  const lines = [`the registry's latest is ${latest}`];
  if (versions.includes(version)) {
    return {
      lines,
      problems: [`${PACKAGE_NAME}@${version} is already published`],
    };
  }
  return { lines: [...lines, `${version} is not published yet`], problems: [] };
}

/**
 * Reads the `npm` environment's protection. It only describes; it fails nothing.
 *
 * @param {{ environment: { protection_rules?: { type: string }[], deployment_branch_policy?: { custom_branch_policies?: boolean } | null }, policies: { name: string, type?: string }[] } | null} input Null when `gh` could not read the environment.
 * @returns {Report}
 */
export function environmentReport(input) {
  if (input === null) {
    return {
      lines: [`the ${ENVIRONMENT} environment could not be read with gh`],
      problems: [],
    };
  }
  const rules = input.environment.protection_rules ?? [];
  const lines = [
    rules.some((rule) => rule.type === "required_reviewers")
      ? `the ${ENVIRONMENT} environment has a required reviewer`
      : `the ${ENVIRONMENT} environment has no required reviewer`,
  ];
  if (input.environment.deployment_branch_policy?.custom_branch_policies) {
    const allowsTags = input.policies.some(
      (policy) => policy.type === "tag" && policy.name.startsWith("v"),
    );
    lines.push(
      allowsTags
        ? `the ${ENVIRONMENT} environment allows a v* tag`
        : `the ${ENVIRONMENT} environment does not allow a v* tag, so a tag-triggered deployment cannot start`,
    );
  }
  return { lines, problems: [] };
}

/**
 * @typedef {{ status: number | null, stdout: string, stderr: string }} Result
 * @typedef {{
 *   read: (file: string) => string,
 *   git: (args: string[]) => Result,
 *   npm: (args: string[]) => Result,
 *   gh: (args: string[]) => Result,
 * }} Tools
 */

/**
 * @param {Result} result
 * @returns {unknown} The parsed JSON of a successful call, null otherwise.
 */
function json(result) {
  const parsed = parseView(result);
  return parsed?.exists ? parsed.value : null;
}

/**
 * Builds the whole report. The tools are passed in so a test can fake them.
 *
 * @param {Tools} tools
 * @returns {Report} The lines to print, ending with `LEFT_FOR_YOU`, and the problems found.
 */
export function checkRelease({ read, git, npm, gh }) {
  const manifest = JSON.parse(read("package.json"));
  const version = manifest.version;
  /** @type {Report[]} */
  const parts = [];
  parts.push({
    lines: [`Release check for ${PACKAGE_NAME} ${version}`],
    problems: [],
  });
  parts.push(
    versionReport({
      manifest: version,
      source: parseSourceVersion(read("src/engine/version.ts")),
      changelog: read("CHANGELOG.md"),
    }),
  );
  const remote = git(["ls-remote", "--tags", "origin", `v${version}`]);
  parts.push(
    tagReport({
      version,
      local: git(["tag", "--list", `v${version}`]).stdout,
      remote: remote.status === 0 ? remote.stdout : null,
    }),
  );

  const pack =
    /** @type {{ size: number, files: { path: string }[] }[] | null} */ (
      json(npm(["pack", "--dry-run", "--json", "--ignore-scripts"]))
    );
  parts.push(
    pack?.[0]
      ? tarballReport({
          manifest,
          files: pack[0].files.map((file) => file.path),
          size: pack[0].size,
          version,
        })
      : { lines: [], problems: ["npm pack --dry-run gave no listing"] },
  );

  const versions = /** @type {string[] | null} */ (
    json(npm(["view", PACKAGE_NAME, "versions", "--json", ...VIEW_FLAGS]))
  );
  const tags = /** @type {{ latest?: string } | null} */ (
    json(npm(["view", PACKAGE_NAME, "dist-tags", "--json", ...VIEW_FLAGS]))
  );
  parts.push(
    registryReport({
      version,
      versions: Array.isArray(versions) ? versions : null,
      latest: tags?.latest ?? null,
    }),
  );

  const environment = json(
    gh(["api", `repos/{owner}/{repo}/environments/${ENVIRONMENT}`]),
  );
  const policies = json(
    gh([
      "api",
      `repos/{owner}/{repo}/environments/${ENVIRONMENT}/deployment-branch-policies`,
    ]),
  );
  parts.push(
    environmentReport(
      environment === null
        ? null
        : {
            environment: /** @type {object} */ (environment),
            policies:
              /** @type {{ branch_policies?: { name: string }[] } | null} */ (
                policies
              )?.branch_policies ?? [],
          },
    ),
  );

  const problems = parts.flatMap((part) => part.problems);
  const lines = parts.flatMap((part) => [
    ...part.lines.map((line) => `ok: ${line}`),
    ...part.problems.map((problem) => `FAIL: ${problem}`),
  ]);
  lines.push(LEFT_FOR_YOU);
  return { lines, problems };
}

/**
 * @param {string[]} args
 * @param {string} command
 * @returns {Result}
 */
function spawn(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  return {
    status: result.error ? null : result.status,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
  };
}

if (isEntryPoint(import.meta.url)) {
  const { lines, problems } = checkRelease({
    read: (file) => readFileSync(file, "utf8"),
    git: (args) => spawn("git", args),
    npm: runNpm,
    gh: (args) => spawn("gh", args),
  });
  for (const line of lines) {
    console.log(line);
  }
  process.exitCode = problems.length === 0 ? 0 : 1;
}
