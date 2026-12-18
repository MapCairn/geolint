// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
/**
 * The entry of the write guard, a Claude Code `PreToolUse` hook:
 *
 *   node scripts/agents/guardHook.mjs        (reads the hook input on stdin)
 *
 * `.claude/settings.json` runs it before every Edit, Write, MultiEdit,
 * NotebookEdit and Bash call. Besides `../entryPoint.mjs` (Node built-ins
 * only) it imports only `guardAgents.mjs`, which imports nothing, and loads
 * the decision code (`guardWrites.mjs`, with the allowlist and the path rules)
 * only for a call by one of the read-only reviewers. That is what lets it fail
 * closed: if the decision code cannot be loaded, the reviewer's call is
 * blocked (exit code 2) with the reason, instead of the hook crashing, which
 * Claude Code reports as a hook error and then lets the call go ahead. A call
 * by the main session or another agent, and input that cannot be read, still
 * pass with no check (the latter with a warning). See `guardWrites.mjs` for
 * what is decided and "Keeping reviewers read-only" in
 * `docs/guides/working-with-agents.md`.
 */
import { isEntryPoint } from "../entryPoint.mjs";
import {
  INSTEAD,
  isReviewerCall,
  parseHookInput,
  UNREADABLE_MESSAGE,
} from "./guardAgents.mjs";

/**
 * @typedef {{ code: 0 | 2, message?: string }} HookResult
 */

/**
 * Loads the decision code.
 *
 * @returns {Promise<{ runHook: (raw: string, env?: { CLAUDE_PROJECT_DIR?: string }) => HookResult }>}
 */
function loadDecisions() {
  return import("./guardWrites.mjs");
}

/**
 * Runs the hook on its input text, loading the decision code only for a
 * reviewer's call and blocking that call if the code will not load or throws.
 *
 * @param {string} raw The text on standard input.
 * @param {{ CLAUDE_PROJECT_DIR?: string }} [env]
 * @returns {Promise<HookResult>}
 */
export async function runHookSafely(raw, env = {}) {
  /** @type {unknown} */
  let input;
  try {
    input = parseHookInput(raw);
  } catch {
    return { code: 0, message: UNREADABLE_MESSAGE };
  }
  if (!isReviewerCall(input)) {
    return { code: 0 };
  }
  try {
    const { runHook } = await loadDecisions();
    return runHook(raw, env);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return {
      code: 2,
      message: `guardWrites could not load its decision code (${why}), so it blocked this call by ${input.agent_type}. ${INSTEAD}`,
    };
  }
}

/**
 * Reads the hook input from standard input.
 *
 * @returns {Promise<string>} The complete input, or empty text after a read failure.
 */
async function readInput() {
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

if (isEntryPoint(import.meta.url)) {
  const { code, message } = await runHookSafely(await readInput(), process.env);
  if (message !== undefined) {
    process.stderr.write(`${message}\n`);
  }
  process.exitCode = code;
}
