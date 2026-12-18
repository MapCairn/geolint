// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
/**
 * Makes a new folder for one agent's scratch files (a pull request body, a
 * comment, a saved issue body), so two agents that work at the same time
 * never write the same file. Without it, agents reuse names such as `pr.md`
 * and one overwrites the other's text.
 *
 *   node scripts/agents/scratchDir.mjs <name>
 *
 * `<name>` is lower-case words and digits joined by single hyphens, at most 40
 * characters, and says whose work it is: `issue-1612` or `pr-1689`. The folder
 * is `<name>-<8 random hex digits>` inside `geolint-agents` in the system's
 * temporary folder, and its path is printed.
 *
 * `geolint-agents` is made with one `mkdir` (mode 0700) if it is missing and
 * is used only when it is a real folder (not a link) that the person owns and
 * that group and others cannot write. Each agent folder is made with one
 * `mkdir` (mode 0700), which fails when anything is already at that path, a
 * link included, so an existing path is never followed or reused; it is then
 * checked to be a real folder of the person's own, and removed again if not.
 * The script writes nothing else and nothing outside the folder it creates.
 *
 * Exit 0 and the path on success, 2 for bad arguments or a folder it will not
 * use.
 */
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync, rmdirSync } from "node:fs";
import { tmpdir as systemTmpdir } from "node:os";
import path from "node:path";
import { isEntryPoint } from "../entryPoint.mjs";

/** The folder in the system's temporary folder that holds every agent folder. */
const PARENT_NAME = "geolint-agents";
const MAX_NAME_LENGTH = 40;
const SUFFIX_BYTES = 4;
const DEFAULT_ATTEMPTS = 5;
const PRIVATE_MODE = 0o700;
const GROUP_OTHER_WRITE = 0o022;
const EXIT_USAGE = 2;

const USAGE = "usage: node scripts/agents/scratchDir.mjs <name>";

/**
 * Whether the text is a name the helper accepts: lower-case letters and digits
 * joined by single hyphens, at most 40 characters.
 *
 * @param {string} name
 * @returns {boolean}
 */
export function isScratchName(name) {
  return (
    name.length <= MAX_NAME_LENGTH && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)
  );
}

/**
 * @typedef {object} Stat
 * @property {() => boolean} isDirectory
 * @property {number} uid
 * @property {number} mode
 */

/**
 * @typedef {object} Dependencies
 * @property {() => string} [tmpdir] The system's temporary folder.
 * @property {() => string} [random] Eight hex digits for the folder name.
 * @property {number} [attempts] How many names to try before giving up.
 * @property {number} [uid] The user id that must own the folders.
 * @property {NodeJS.Platform} [platform] The operating system; on `win32` the permission bits are not read, because Windows reports them as 0o666 or 0o777.
 * @property {(file: string) => Stat} [lstat] Reads a path without following a link.
 * @property {(line: string) => void} [log] Receives the path.
 * @property {(line: string) => void} [error] Receives a usage or other error.
 */

/**
 * Whether a path is a real folder (not a link) that the person owns.
 *
 * @param {Stat} found
 * @param {number | undefined} uid
 * @returns {boolean}
 */
function isOwnFolder(found, uid) {
  return found.isDirectory() && (uid === undefined || found.uid === uid);
}

/**
 * `geolint-agents` in the temporary folder, made if missing and checked to be
 * a real folder (not a link) that belongs to the person and that group and
 * others cannot write.
 *
 * @param {string} tempFolder
 * @param {number | undefined} uid
 * @param {(file: string) => Stat} lstat
 * @param {NodeJS.Platform} platform
 * @returns {string}
 */
function sharedParent(tempFolder, uid, lstat, platform) {
  const parent = path.join(realpathSync(tempFolder), PARENT_NAME);
  try {
    mkdirSync(parent, { mode: PRIVATE_MODE });
  } catch (cause) {
    if (/** @type {NodeJS.ErrnoException} */ (cause).code !== "EEXIST") {
      throw cause;
    }
  }
  const found = lstat(parent);
  const shared = platform !== "win32" && (found.mode & GROUP_OTHER_WRITE) !== 0;
  if (!isOwnFolder(found, uid) || shared) {
    throw new Error(
      `${parent} is not your own folder that only you can write, so it is not used`,
    );
  }
  return parent;
}

/**
 * Makes `<name>-<random>` in `geolint-agents` in the temporary folder and
 * returns its path.
 *
 * @param {string} name
 * @param {Dependencies} [dependencies]
 * @returns {string}
 */
export function createScratchDir(name, dependencies = {}) {
  const {
    tmpdir = systemTmpdir,
    random = () => randomBytes(SUFFIX_BYTES).toString("hex"),
    attempts = DEFAULT_ATTEMPTS,
    uid = process.getuid?.(),
    lstat = lstatSync,
    platform = process.platform,
  } = dependencies;
  if (!isScratchName(name)) {
    throw new Error(
      "the name must be lower-case words and digits joined by single hyphens, at most 40 characters",
    );
  }
  const parent = sharedParent(tmpdir(), uid, lstat, platform);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const folder = path.join(parent, `${name}-${random()}`);
    try {
      mkdirSync(folder, { mode: PRIVATE_MODE });
    } catch (cause) {
      if (/** @type {NodeJS.ErrnoException} */ (cause).code === "EEXIST") {
        continue;
      }
      throw cause;
    }
    if (!isOwnFolder(lstat(folder), uid)) {
      rmdirSync(folder);
      throw new Error(`${folder} is not a folder of your own`);
    }
    return folder;
  }
  throw new Error(`could not make a new folder for ${name}`);
}

/**
 * Parses the arguments, makes the folder and prints its path.
 *
 * @param {string[]} args
 * @param {Dependencies} [dependencies]
 * @returns {number} The exit code.
 */
export function main(args, dependencies = {}) {
  const { log = console.log, error = console.error } = dependencies;
  const [name, ...rest] = args;
  if (name === undefined || !isScratchName(name) || rest.length > 0) {
    error(USAGE);
    return EXIT_USAGE;
  }
  try {
    log(createScratchDir(name, dependencies));
    return 0;
  } catch (cause) {
    error(cause instanceof Error ? cause.message : String(cause));
    return EXIT_USAGE;
  }
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
