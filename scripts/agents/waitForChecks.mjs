// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
/**
 * Waits for the checks of one pull request, so an agent whose tool refuses a
 * foreground `sleep` has an allowed way to wait for CI.
 *
 *   node scripts/agents/waitForChecks.mjs <pull request number> [--timeout <seconds>]
 *
 * Once a minute it reads the pull request's head sha (`gh pr view <n> --json
 * headRefOid`), all its checks (`gh pr checks <n> --json name,bucket`), the
 * required ones (the same with `--required`) and the head again. It prints one
 * line for each poll and ends with a line that is `pass`, `fail` or `pending`
 * (the timeout ran out). Only those
 * read-only calls are made, with fixed arguments, and no output of gh is
 * printed, so a token cannot reach the log.
 *
 * `pass` needs two polls in a row where at least one check exists, every check
 * is `pass` or `skipping`, the head did not change and the set of check names
 * is the same, and the required checks (`gh pr checks <n> --required`) are a
 * non-empty list in which every name is in the full list as passing, so a
 * check that registers late (the `e2e` shards) or one that flaps cannot slip
 * through. A pull request with no required check never passes. A failed or
 * cancelled check on the current head ends the wait at once; one seen while the head was changing is ignored,
 * because it belongs to the older head, and the wait starts again.
 *
 * Run it in the background and read its output when it finishes.
 *
 * Exit 0 when every check passed, 1 when one failed, 2 for bad arguments or
 * when gh cannot be read, 3 when the timeout ran out first.
 */
import { spawnSync } from "node:child_process";
import { isEntryPoint } from "../entryPoint.mjs";

/** The repository the checks are read from. */
const REPO = "MapCairn/geolint";
/** Seconds between two polls. */
export const INTERVAL_SECONDS = 60;
/** Seconds to wait when `--timeout` is not given. */
export const DEFAULT_TIMEOUT_SECONDS = 1800;
/** The longest `--timeout` that is accepted, in seconds. */
export const MAX_TIMEOUT_SECONDS = 7200;
const MS_PER_SECOND = 1000;
const GH_CALL_TIMEOUT_MS = 60_000;
const MAX_BUFFER_BYTES = 16 * 1024 * 1024;

const EXIT_PASS = 0;
const EXIT_FAIL = 1;
const EXIT_USAGE = 2;
const EXIT_TIMEOUT = 3;

const USAGE =
  "usage: node scripts/agents/waitForChecks.mjs <pull request number> [--timeout <seconds>]";

/**
 * @typedef {object} Check
 * @property {string} name
 * @property {string} bucket One of `pass`, `fail`, `pending`, `skipping`, `cancel`.
 */

/**
 * @typedef {object} Answer
 * @property {number | null} status The exit code of gh, or null if it did not run.
 * @property {string} stdout
 * @property {string} [stderr]
 */

/**
 * @typedef {object} Dependencies
 * @property {(args: string[]) => Answer} [run] Runs gh with these arguments.
 * @property {() => number} [now] The time in milliseconds.
 * @property {(ms: number) => Promise<void>} [sleep] Waits.
 * @property {(line: string) => void} [log] Receives a status line.
 * @property {(line: string) => void} [error] Receives a usage or gh error.
 */

/**
 * The pull request number and timeout from the command line, or undefined for
 * anything else: a number with no leading zero, then at most `--timeout` and a
 * whole number of seconds from 1 to `MAX_TIMEOUT_SECONDS` as a separate word.
 *
 * @param {string[]} args
 * @returns {{ number: number, timeoutSeconds: number } | undefined}
 */
export function parseArguments(args) {
  const [number, flag, seconds, ...rest] = args;
  if (number === undefined || !/^[1-9][0-9]{0,6}$/.test(number)) {
    return undefined;
  }
  if (flag === undefined) {
    return { number: Number(number), timeoutSeconds: DEFAULT_TIMEOUT_SECONDS };
  }
  const valid =
    flag === "--timeout" &&
    rest.length === 0 &&
    seconds !== undefined &&
    /^[1-9][0-9]{0,6}$/.test(seconds) &&
    Number(seconds) <= MAX_TIMEOUT_SECONDS;
  return valid
    ? { number: Number(number), timeoutSeconds: Number(seconds) }
    : undefined;
}

/**
 * Whether the checks have passed, failed or are still running. No check at all
 * is pending, because none has started. A failed or cancelled check decides it
 * before the rest finish.
 *
 * @param {Check[]} checks
 * @returns {{ result: "pass" | "fail" | "pending", passed: number, pending: number, failed: number }}
 */
export function summarise(checks) {
  const count = (/** @type {string[]} */ buckets) =>
    checks.filter((check) => buckets.includes(check.bucket)).length;
  const passed = count(["pass", "skipping"]);
  const pending = checks.length - count(["pass", "skipping", "fail", "cancel"]);
  const failed = count(["fail", "cancel"]);
  if (failed > 0) {
    return { result: "fail", passed, pending, failed };
  }
  const done = checks.length > 0 && passed === checks.length;
  return { result: done ? "pass" : "pending", passed, pending, failed };
}

/**
 * Runs `gh` for real.
 *
 * @param {string[]} args
 * @returns {Answer}
 */
function runGh(args) {
  const { status, stdout, stderr } = spawnSync("gh", args, {
    encoding: "utf8",
    timeout: GH_CALL_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER_BYTES,
  });
  return { status, stdout: stdout ?? "", stderr: stderr ?? "" };
}

/**
 * Reads every check of a pull request: one `gh pr checks` call with fixed
 * arguments. gh exits 8 while a check is pending and 1 after a failure but
 * still prints the list, so the list decides; a pull request with no check
 * reported yet is an empty list. Any other failure throws with
 * the exit code only, never gh's output.
 *
 * @param {number} number
 * @param {(args: string[]) => Answer} [run]
 * @param {boolean} [required] Read only the required checks.
 * @returns {Check[]}
 */
export function readChecks(number, run = runGh, required = false) {
  const {
    status,
    stdout,
    stderr = "",
  } = run([
    "pr",
    "checks",
    String(number),
    "--repo",
    REPO,
    ...(required ? ["--required"] : []),
    "--json",
    "name,bucket",
  ]);
  if (status === null) {
    throw new Error("gh pr checks did not run");
  }
  if (stdout.trim() === "" && /no (required )?checks reported/.test(stderr)) {
    return [];
  }
  if (stdout.trim() === "") {
    throw new Error(`gh pr checks failed with exit code ${status}`);
  }
  let list;
  try {
    list = JSON.parse(stdout);
  } catch {
    list = undefined;
  }
  if (!Array.isArray(list)) {
    throw new Error("gh pr checks gave output that is not a list");
  }
  return list;
}

/**
 * Whether there is at least one required check and each one is in the list of
 * all checks as passing or skipping. A required check that has not registered
 * (a fork's workflows awaiting approval, or a gap between polls) is missing
 * from the list, so it blocks the pass.
 *
 * @param {Check[]} required
 * @param {Check[]} checks
 * @returns {boolean}
 */
export function requiredPassed(required, checks) {
  return (
    required.length > 0 &&
    required.every((wanted) =>
      checks.some(
        (check) =>
          check.name === wanted.name &&
          (check.bucket === "pass" || check.bucket === "skipping"),
      ),
    )
  );
}

/**
 * Reads the full head sha of a pull request with one `gh pr view` call.
 *
 * @param {number} number
 * @param {(args: string[]) => Answer} [run]
 * @returns {string}
 */
export function readHead(number, run = runGh) {
  const { status, stdout } = run([
    "pr",
    "view",
    String(number),
    "--repo",
    REPO,
    "--json",
    "headRefOid",
  ]);
  if (status === null) {
    throw new Error("gh pr view did not run");
  }
  if (stdout.trim() === "") {
    throw new Error(`gh pr view failed with exit code ${status}`);
  }
  let head;
  try {
    head = JSON.parse(stdout).headRefOid;
  } catch {
    head = undefined;
  }
  if (typeof head !== "string" || !/^[0-9a-f]{40}$/.test(head)) {
    throw new Error("gh pr view gave no head sha");
  }
  return head;
}

/**
 * Polls until the checks pass on two polls in a row, one fails on the current
 * head, or the timeout would pass before the next poll.
 *
 * @param {number} number
 * @param {number} timeoutSeconds
 * @param {Dependencies} [dependencies]
 * @returns {Promise<number>} The exit code.
 */
export async function wait(number, timeoutSeconds, dependencies = {}) {
  const {
    run = runGh,
    now = Date.now,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log = console.log,
  } = dependencies;
  const started = now();
  /** @type {{ head: string, names: string, settled: boolean } | undefined} */
  let previous;
  for (;;) {
    const before = readHead(number, run);
    const checks = readChecks(number, run);
    const required = readChecks(number, run, true);
    const after = readHead(number, run);
    const { result, passed, pending, failed } = summarise(checks);
    const names = [checks, required]
      .map((list) =>
        list
          .map((check) => check.name)
          .sort()
          .join("\n"),
      )
      .join("\n--\n");
    const moved = before !== after || (previous && previous.head !== after);
    log(
      `#${number}: ${passed} passed, ${pending} pending, ${failed} failed (head ${after.slice(0, 7)}${moved ? ", head changed" : ""})`,
    );
    if (!moved && result === "fail") {
      log("fail");
      return EXIT_FAIL;
    }
    const settled =
      !moved && result === "pass" && requiredPassed(required, checks);
    if (settled && previous?.settled && previous.names === names) {
      log("pass");
      return EXIT_PASS;
    }
    previous = { head: after, names, settled };
    const elapsed = (now() - started) / MS_PER_SECOND;
    if (elapsed + INTERVAL_SECONDS > timeoutSeconds) {
      log(`pending: timed out after ${Math.round(elapsed)} seconds`);
      return EXIT_TIMEOUT;
    }
    await sleep(INTERVAL_SECONDS * MS_PER_SECOND);
  }
}

/**
 * Parses the arguments and waits.
 *
 * @param {string[]} args
 * @param {Dependencies} [dependencies]
 * @returns {Promise<number>} The exit code.
 */
export async function main(args, dependencies = {}) {
  const { error = console.error } = dependencies;
  const request = parseArguments(args);
  if (request === undefined) {
    error(USAGE);
    return EXIT_USAGE;
  }
  try {
    return await wait(request.number, request.timeoutSeconds, dependencies);
  } catch (cause) {
    error(cause instanceof Error ? cause.message : String(cause));
    return EXIT_USAGE;
  }
}

if (isEntryPoint(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
