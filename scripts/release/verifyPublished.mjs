// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
/**
 * The post-release check: installs a published version of `@mapcairn/geolint`
 * from the npm registry into a throwaway folder outside the repository, runs
 * the installed `geolint` command on a clean and a dirty fixture, checks the
 * registry signatures with `npm audit signatures`, says whether the version
 * has a provenance attestation and sits under the right dist-tag.
 *
 *   pnpm run release:verify-published <version> [<tarball-folder>]
 *
 * With the folder of the release's downloaded tarball (the one
 * `verifyRelease.mjs tarball` checks), it also compares the registry's
 * `dist.integrity` and `dist.shasum` with that tarball, so the bytes on npm are
 * shown to be the attested ones. Without the folder it says it did not compare.
 *
 * It only reads the registry and installs into the throwaway folder, which it
 * removes. It never publishes, logs in or changes who may publish. Run it after
 * the workflow's `npm` job has published. It needs a network.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isEntryPoint } from "../entryPoint.mjs";
import { parseView, runNode, runNpm } from "./npm.mjs";
import { tarballIn } from "./verifyRelease.mjs";

/** The package a release publishes. */
const PACKAGE_NAME = "@mapcairn/geolint";

/** A version as the release tag spells it, without the `v`. */
const VERSION =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/;

/** The exit status of a lint that finds an error. */
const EXIT_ERROR = 2;

const USAGE =
  "Usage: pnpm run release:verify-published <version> [<tarball-folder>], such as 2.0.0 or 2.1.0-rc.1 (no leading v). The folder holds the release's downloaded tarball, so the registry's digests can be compared with it.";

const REPOSITORY = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

/**
 * @param {string[]} argv The arguments after the script name.
 * @returns {{ version: string, folder?: string }}
 * @throws {Error} When the arguments are not a version and an optional folder.
 */
export function parsePublishedArguments(argv) {
  const [version, folder] = argv;
  if (
    argv.length < 1 ||
    argv.length > 2 ||
    !VERSION.test(version ?? "") ||
    (folder !== undefined && (folder === "" || folder.startsWith("-")))
  ) {
    throw new Error(USAGE);
  }
  return folder === undefined ? { version } : { version, folder };
}

/**
 * @param {string} folder The folder to test.
 * @param {string} repository The repository's root.
 * @returns {boolean} Whether the folder is neither the repository nor inside it.
 */
export function isOutsideRepository(folder, repository) {
  const relative = path.relative(repository, folder);
  return relative.startsWith("..") || path.isAbsolute(relative);
}

/**
 * @param {{ attestations?: { provenance?: unknown } }} dist What `npm view <name>@<version> dist --json` printed.
 * @returns {{ lines: string[], problems: string[] }} A version published by the workflow has a provenance attestation.
 */
export function provenanceReport(dist) {
  if (dist.attestations?.provenance !== undefined) {
    return { lines: ["published with a provenance attestation"], problems: [] };
  }
  return {
    lines: [],
    problems: ["the registry holds no provenance attestation for this version"],
  };
}

/**
 * @param {Record<string, string>} tags What `npm view <name> dist-tags --json` printed.
 * @param {string} version
 * @returns {{ lines: string[], problems: string[] }} A final version sits under `latest`, a prerelease under `next` and never under `latest`.
 */
export function distTagReport(tags, version) {
  const prerelease = version.includes("-");
  const expected = prerelease ? "next" : "latest";
  const lines = [`dist-tags: ${JSON.stringify(tags)}`];
  const problems = [];
  if (tags[expected] !== version) {
    problems.push(
      `the dist-tag ${expected} is ${tags[expected]}, not ${version}`,
    );
  }
  if (prerelease && tags.latest === version) {
    problems.push(`the prerelease ${version} is under the dist-tag latest`);
  }
  return { lines, problems };
}

/**
 * The digests npm records for a tarball: `integrity` is the SHA-512 as a
 * Subresource Integrity string, `shasum` the SHA-1 in hexadecimal.
 *
 * @param {Uint8Array} bytes
 * @returns {{ integrity: string, shasum: string }}
 */
function npmDigests(bytes) {
  return {
    integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}`,
    shasum: createHash("sha1").update(bytes).digest("hex"),
  };
}

/**
 * Compares the registry's digests of the version with those of the attested
 * tarball from the release, whoever uploaded it.
 *
 * @param {{ folder: string | undefined, dist: { integrity?: string, shasum?: string } }} input
 * @returns {{ lines: string[], problems: string[] }}
 */
export function integrityReport({ folder, dist }) {
  if (folder === undefined) {
    return {
      lines: [
        "The registry's bytes were not compared with the attested tarball (no tarball folder was given).",
      ],
      problems: [],
    };
  }
  if (dist.integrity === undefined || dist.shasum === undefined) {
    return {
      lines: [],
      problems: ["the registry gave no integrity or shasum to compare"],
    };
  }
  const expected = npmDigests(readFileSync(tarballIn(folder)));
  const sha512 = dist.integrity
    .split(/\s+/)
    .filter((hash) => hash.startsWith("sha512-"));
  if (
    sha512.length === 1 &&
    sha512[0] === expected.integrity &&
    dist.shasum === expected.shasum
  ) {
    return {
      lines: [
        `the registry's digests match the attested tarball (${expected.integrity})`,
      ],
      problems: [],
    };
  }
  return {
    lines: [],
    problems: [
      `the registry's integrity ${dist.integrity} (shasum ${dist.shasum}) differs from the attested tarball's ${expected.integrity} (shasum ${expected.shasum})`,
    ],
  };
}

/**
 * @typedef {{ status: number | null, stdout: string, stderr: string }} Result
 * @typedef {{
 *   npm: (args: string[], options?: object) => Result,
 *   node: (args: string[], options?: object) => Result,
 *   workFolder: string,
 *   repository: string,
 * }} Tools
 */

/**
 * Runs the whole check. The tools are passed in so a test can fake them.
 *
 * @param {{ version: string, folder?: string }} input
 * @param {Tools} tools
 * @returns {{ lines: string[], problems: string[] }}
 */
export function verifyPublished({ version, folder }, tools) {
  const { npm, node, workFolder, repository } = tools;
  /** @type {string[]} */
  const lines = [];
  /** @type {string[]} */
  const problems = [];
  const merge = (
    /** @type {{ lines: string[], problems: string[] }} */ part,
  ) => {
    lines.push(...part.lines);
    problems.push(...part.problems);
  };
  const spec = `${PACKAGE_NAME}@${version}`;

  const dist = parseView(npm(["view", spec, "dist", "--json"]));
  if (dist === null || !dist.exists) {
    problems.push(
      dist === null
        ? `${spec}: the registry gave no usable answer`
        : `${spec} is not on the registry`,
    );
    return { lines, problems };
  }
  const distValue =
    /** @type {Parameters<typeof integrityReport>[0]["dist"]} */ (dist.value);
  merge(provenanceReport(/** @type {object} */ (distValue)));
  merge(integrityReport({ folder, dist: distValue }));

  const tags = parseView(npm(["view", PACKAGE_NAME, "dist-tags", "--json"]));
  if (tags === null || !tags.exists) {
    problems.push("the dist-tags could not be read from the registry");
  } else {
    merge(
      distTagReport(
        /** @type {Record<string, string>} */ (tags.value),
        version,
      ),
    );
  }

  const install = npm(
    ["install", spec, "--ignore-scripts", "--no-audit", "--no-fund"],
    { cwd: workFolder },
  );
  if (install.status !== 0) {
    problems.push(`npm install of ${spec} failed:\n${install.stderr}`);
    return { lines, problems };
  }
  lines.push(`installed ${spec} into a throwaway folder`);
  const signatures = npm(["audit", "signatures"], { cwd: workFolder });
  if (signatures.status === 0) {
    lines.push("npm audit signatures passed");
  } else {
    problems.push(
      `npm audit signatures failed:\n${signatures.stdout}${signatures.stderr}`,
    );
  }

  const bin = path.join(
    workFolder,
    "node_modules",
    "@mapcairn",
    "geolint",
    "dist",
    "cli",
    "bin.js",
  );
  const smoke = path.join(repository, "scripts", "smoke");
  const geolint = (/** @type {string[]} */ args) =>
    node([bin, ...args], { cwd: workFolder });
  const reported = geolint(["--version"]);
  if (reported.status === 0 && reported.stdout.includes(version)) {
    lines.push(`the installed geolint reports ${version}`);
  } else {
    problems.push(`the installed geolint --version did not print ${version}`);
  }
  if (geolint([path.join(smoke, "clean.geojson")]).status !== 0) {
    problems.push("the installed geolint found fault with a clean fixture");
  }
  if (geolint([path.join(smoke, "dirty.geojson")]).status !== EXIT_ERROR) {
    problems.push(
      `the installed geolint did not exit ${EXIT_ERROR} on a dirty fixture`,
    );
  }
  if (problems.length === 0) {
    lines.push(
      "the installed geolint passed a clean fixture and failed a dirty one",
    );
  }
  return { lines, problems };
}

/**
 * @param {string[]} argv
 * @param {(line: string) => void} out
 * @returns {number} The exit code.
 */
export function main(argv, out) {
  const input = parsePublishedArguments(argv);
  const workFolder = realpathSync(
    mkdtempSync(path.join(tmpdir(), "geolint-published-")),
  );
  try {
    if (!isOutsideRepository(workFolder, REPOSITORY)) {
      throw new Error(
        `The throwaway folder ${workFolder} is inside the repository.`,
      );
    }
    const tools = {
      npm: runNpm,
      node: runNode,
      workFolder,
      repository: REPOSITORY,
    };
    const { lines, problems } = verifyPublished(input, tools);
    for (const line of lines) {
      out(`ok: ${line}`);
    }
    for (const problem of problems) {
      out(`FAIL: ${problem}`);
    }
    return problems.length === 0 ? 0 : 1;
  } finally {
    rmSync(workFolder, { recursive: true, force: true });
  }
}

if (isEntryPoint(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2), console.log);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
