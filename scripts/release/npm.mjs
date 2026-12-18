// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Where npm's command line script is, so it runs with `node` on every system
 * and no shell. `npm run` sets `npm_execpath`; run directly, the script sits
 * beside the node binary (the Windows installer) or in `lib/node_modules`
 * (Unix installers and version managers).
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string} [execPath] The node binary.
 * @returns {string} The absolute path of `npm-cli.js`.
 * @throws {Error} When npm cannot be found.
 */
export function npmCliPath(env = process.env, execPath = process.execPath) {
  const fromEnv = env.npm_execpath;
  if (fromEnv && /npm-cli\.[cm]?js$/.test(fromEnv) && existsSync(fromEnv)) {
    return fromEnv;
  }
  const folder = path.dirname(execPath);
  const found = [
    path.join(folder, "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(folder, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ].find((candidate) => existsSync(candidate));
  if (found === undefined) {
    throw new Error("Could not find npm. Run this through `pnpm run`.");
  }
  return found;
}

/**
 * The environment without the `npm_*` variables that `pnpm run` and `npm run`
 * set (a child npm would read them as configuration and work on this
 * repository) and without `NODE_PATH`.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {NodeJS.ProcessEnv}
 */
export function isolatedEnvironment(env = process.env) {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([name]) =>
        !(
          name.toLowerCase().startsWith("npm_") ||
          name.toUpperCase() === "NODE_PATH"
        ),
    ),
  );
}

/**
 * Runs npm with an argument array and no shell.
 *
 * @param {string[]} args
 * @param {import("node:child_process").SpawnSyncOptions} [options]
 * @returns {{ status: number | null, stdout: string, stderr: string }}
 */
export function runNpm(args, options = {}) {
  const result = spawnSync(process.execPath, [npmCliPath(), ...args], {
    encoding: "utf8",
    env: isolatedEnvironment(),
    ...options,
  });
  return {
    status: result.status,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
  };
}

/**
 * @param {string} stderr What a failed `npm view` printed.
 * @returns {boolean} Whether the registry said the package or version does not exist.
 */
export function isNotFound(stderr) {
  return /\bE404\b|404 Not Found/.test(stderr);
}

/**
 * Reads the JSON of one `npm view` call.
 *
 * @param {{ status: number | null, stdout: string, stderr: string }} result
 * @returns {{ exists: false } | { exists: true, value: unknown } | null} Null when the registry gave no usable answer.
 */
export function parseView(result) {
  if (result.status !== 0) {
    return isNotFound(result.stderr) ? { exists: false } : null;
  }
  try {
    return { exists: true, value: JSON.parse(result.stdout) };
  } catch {
    return null;
  }
}

/**
 * Runs a node script with no shell and the isolated environment.
 *
 * @param {string[]} args The arguments for `node`.
 * @param {import("node:child_process").SpawnSyncOptions} [options]
 * @returns {{ status: number | null, stdout: string, stderr: string }}
 */
export function runNode(args, options = {}) {
  const result = spawnSync(process.execPath, args, {
    encoding: "utf8",
    env: isolatedEnvironment(),
    ...options,
  });
  return {
    status: result.status,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
  };
}

/** Pins the registry, so a configured mirror or scope setting cannot answer. */
export const REGISTRY_FLAG = "--registry=https://registry.npmjs.org/";

/** The flags of every `npm view`: the pinned registry and no stale cache. */
export const VIEW_FLAGS = [REGISTRY_FLAG, "--prefer-online"];

/** The variables a command needs to start, on Linux, macOS and Windows. */
const SANDBOX_KEEP = new Set([
  "PATH",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "PATHEXT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "TERM",
]);

/**
 * The environment for the commands that install and run the published
 * package: only what a command needs to start, with the home folders pointed
 * at the throwaway folder. Tokens (`NODE_AUTH_TOKEN`, `GH_TOKEN`,
 * `GITHUB_TOKEN`, `NPM_TOKEN`), `NODE_OPTIONS`, `NODE_PATH`, the `npm_*`
 * settings and the user's `~/.npmrc` do not reach the published code.
 *
 * @param {string} home The throwaway folder.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {NodeJS.ProcessEnv}
 */
export function sandboxEnvironment(home, env = process.env) {
  const kept = Object.entries(env).filter(([name]) =>
    SANDBOX_KEEP.has(name.toUpperCase()),
  );
  return { ...Object.fromEntries(kept), HOME: home, USERPROFILE: home };
}
