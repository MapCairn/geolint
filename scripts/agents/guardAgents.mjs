// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
/**
 * What the hook entry (`guardHook.mjs`) needs before it loads the rest of the
 * guard: which agents the guard applies to, and how to read the hook input and
 * report the result. It imports nothing, so it cannot fail to load, which is
 * what lets the entry block a guarded agent's call when the rest of the guard
 * will not load.
 */

/**
 * The agents the guard applies to: the reviewers, which are read-only except
 * that `test-reviewer` edits code inside a scratch worktree of its own. The
 * names are the `name` of each file in `.claude/agents`.
 */
export const READ_ONLY_AGENTS = [
  "fresh-eyes-reviewer",
  "lean-reviewer",
  "security-reviewer",
  "test-reviewer",
];

/** What a reviewer is told to do when it is blocked. */
export const INSTEAD =
  "Report the change you wanted in your findings instead of making it; the caller decides, and do not reword the call.";

/** What the hook says when it cannot read its input, and so did not check the call. */
export const UNREADABLE_MESSAGE =
  "guardWrites could not read the hook input, so it did not check this call.";

/**
 * Parses the text on standard input, without a leading byte order mark.
 *
 * @param {string} raw
 * @returns {unknown}
 * @throws {SyntaxError} When the text is not JSON.
 */
export function parseHookInput(raw) {
  return JSON.parse(raw.replace(/^\uFEFF/, ""));
}

/**
 * Whether the hook input is a call by one of the guarded agents.
 *
 * @param {unknown} input
 * @returns {input is Record<string, any>}
 */
export function isReviewerCall(input) {
  return (
    typeof input === "object" &&
    input !== null &&
    typeof (/** @type {any} */ (input).agent_type) === "string" &&
    READ_ONLY_AGENTS.includes(/** @type {any} */ (input).agent_type)
  );
}

/**
 * Describes a thrown value for a refusal, falling back when describing it
 * throws too (a value with a null prototype, a \`toString\` or a \`message\`
 * getter that throws), so the caller can still block the call.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function describeError(error) {
  try {
    return error instanceof Error ? String(error.message) : String(error);
  } catch {
    return "unknown error";
  }
}

/**
 * Reads the hook input from standard input.
 *
 * @returns {Promise<string>} The complete input, or empty text after a read failure.
 */
export async function readInput() {
  const chunks = [];
  try {
    for await (const chunk of process.stdin) {
      chunks.push(chunk);
    }
  } catch {
    return "";
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Hands the hook result to Claude Code: any message on standard error, and the
 * code as the exit code.
 *
 * @param {{ code: 0 | 2, message?: string }} result
 */
export function finish({ code, message }) {
  if (message !== undefined) {
    process.stderr.write(`${message}\n`);
  }
  process.exitCode = code;
}
