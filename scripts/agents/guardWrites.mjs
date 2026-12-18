// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
/**
 * The decisions of the write guard, which keeps the read-only review agents
 * from writing to the repository or changing shared state. The hook entry,
 * `guardHook.mjs`, loads this module for a reviewer's call; `.claude/settings.json`
 * runs that entry before every Edit, Write, MultiEdit, NotebookEdit and Bash
 * call. The hook input names the calling subagent in
 * `agent_type` (Claude Code adds it only inside a subagent, or in a session
 * started with `--agent`), so the guard acts on the agents in
 * `READ_ONLY_AGENTS` and lets everyone else through: the main session and the
 * `implementer` are never blocked. A blocked call exits with code 2 and the
 * reason on standard error, which Claude Code shows to the agent.
 *
 * A reviewer may write a file only inside a worktree under
 * `.claude/worktrees/<name>/` of the project (the detached worktree it makes
 * for its own experiments) or inside the session scratchpad (a `scratchpad`
 * folder below `claude-<digits>` in the temporary folder), never in a `.git`
 * folder. The scratchpad is not allowed on Windows, where its place is not
 * known. `guardPaths.mjs` reads paths in the forms of macOS,
 * Linux and Windows (backslashes, drive letters, Git Bash `/c/` paths, `\\?\`
 * prefixes, `.` and `..`, case-insensitive file systems, symbolic links).
 *
 * A Bash command must be on the default-deny allowlist in
 * `guardAllowlist.mjs`: plain words with no shell syntax, matching one of the
 * listed commands and its options. Nothing else reads the command, so the list
 * is the whole rule.
 *
 * It is a tripwire, not a sandbox. The allowed commands run with the agent's
 * own permissions, `git fetch` and `gh` reach the network, and the guard sees
 * the command's text, not what a program does (Vitest, for `test-reviewer`,
 * runs whatever the worktree's tests do). Tools other than Claude Code do not
 * run it. A fault in the guard never blocks the main session or another
 * agent: input it cannot read exits 0 with a warning, and only a failure while
 * deciding on a reviewer's own call blocks it, and so does a failure to load
 * this module (`guardHook.mjs`). If the entry itself is missing or times out,
 * Claude Code reports a hook error and lets the call go ahead, which no script
 * can change. See "Keeping reviewers read-only" in
 * `docs/guides/working-with-agents.md`.
 */
import { readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { isEntryPoint } from "../entryPoint.mjs";
import {
  describeError,
  finish,
  INSTEAD,
  isReviewerCall,
  parseHookInput,
  READ_ONLY_AGENTS,
  readInput,
  UNREADABLE_MESSAGE,
} from "./guardAgents.mjs";
import { checkAllowlist } from "./guardAllowlist.mjs";
import {
  canWrite,
  projectOf,
  realpathOfExisting,
  resolvePath,
  show,
  ZONE,
} from "./guardPaths.mjs";

/** The tools that name the file they write, and the input field that holds it. */
const FILE_TOOLS = new Map([
  ["Edit", "file_path"],
  ["Write", "file_path"],
  ["MultiEdit", "file_path"],
  ["NotebookEdit", "notebook_path"],
]);

/**
 * @typedef {{ allow: true } | { allow: false, reason: string }} Decision
 */

/**
 * The refusal of a file write, with the agent's name, why, and where it may write.
 *
 * @param {string} agent
 * @param {string} what
 * @returns {Decision}
 */
function refuse(agent, what) {
  return refuseCommand(
    agent,
    `${what}. It may write only inside a worktree it made under .claude/worktrees/<name>/ or the session scratchpad. ${INSTEAD}`,
  );
}

/**
 * The refusal of a command, whose reason already says how to ask for it.
 *
 * @param {string} agent
 * @param {string} reason
 * @returns {Decision}
 */
function refuseCommand(agent, reason) {
  return {
    allow: false,
    reason: `${agent} is a read-only reviewer: ${reason}`,
  };
}

/**
 * @returns {import("./guardPaths.mjs").Platform}
 */
function thisPlatform() {
  return process.platform === "win32" || process.platform === "darwin"
    ? process.platform
    : "linux";
}

/**
 * The temporary folders that can hold a session scratchpad: the system's own,
 * and the two Unix folders that macOS and Linux use for it, since the
 * session scratchpad is made there whatever `TMPDIR` says.
 *
 * @returns {string[]}
 */
function defaultTempDirs() {
  const unix = ["/", "/private/"].map((prefix) => `${prefix}tmp`);
  return [...new Set([tmpdir(), ...unix])];
}

/** A worktree's `.git` file is one short line; anything larger is not one. */
const MAX_GIT_FILE_BYTES = 4096;

/**
 * Reads a small regular file as text, or gives nothing for a folder, a missing
 * file, a large one or one that cannot be read.
 *
 * @param {string} file
 * @returns {string | undefined}
 */
function readSmallText(file) {
  try {
    const stats = statSync(file);
    return stats.isFile() && stats.size <= MAX_GIT_FILE_BYTES
      ? readFileSync(file, "utf8")
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Decides on a write by a file tool.
 *
 * @param {string} agent
 * @param {unknown} raw The path the tool was given.
 * @param {string} cwd
 * @param {import("./guardPaths.mjs").Context} context
 * @returns {Decision}
 */
function decideFile(agent, raw, cwd, context) {
  const place = resolvePath(raw, cwd, context.platform);
  if (canWrite(place, context)) {
    return { allow: true };
  }
  const shown = typeof raw === "string" && raw !== "" ? raw : "a missing path";
  return refuse(agent, `writing ${shown} is outside .claude/worktrees/<name>/`);
}

/**
 * Decides on a Bash command.
 *
 * @param {string} agent
 * @param {unknown} command
 * @param {string} cwd
 * @param {import("./guardPaths.mjs").Context} context
 * @returns {Decision}
 */
function decideCommand(agent, command, cwd, context) {
  const here = resolvePath(cwd, null, context.platform);
  const walk = { cwd: here === undefined ? null : show(here), context };
  const text = typeof command === "string" ? command : "";
  const reason = checkAllowlist(text, agent, walk);
  return reason === undefined
    ? { allow: true }
    : refuseCommand(agent, `${reason}. Do not reword the call.`);
}

/**
 * Decides whether a tool call may go ahead.
 *
 * @param {Record<string, any>} input The hook input Claude Code sends.
 * @param {object} [options]
 * @param {string} [options.projectDir] The project folder (`CLAUDE_PROJECT_DIR`).
 * @param {import("./guardPaths.mjs").Platform} [options.platform] Defaults to this system.
 * @param {(p: string) => string} [options.realpath] Follows symbolic links.
 * @param {string[]} [options.tempDirs] The system's temporary folders.
 * @param {(p: string) => string | undefined} [options.readText] Reads a worktree's `.git` file.
 * @returns {Decision}
 */
export function decide(input, options = {}) {
  const agent = input.agent_type;
  if (typeof agent !== "string" || !READ_ONLY_AGENTS.includes(agent)) {
    return { allow: true };
  }
  const tool = String(input.tool_name);
  const field = FILE_TOOLS.get(tool);
  if (field === undefined && tool !== "Bash") {
    return { allow: true };
  }
  const platform = options.platform ?? thisPlatform();
  const cwd = typeof input.cwd === "string" ? input.cwd : "";
  const project = projectOf(options.projectDir, cwd, platform);
  if (project === undefined) {
    return refuse(
      agent,
      "the project folder could not be found, so no path can be checked",
    );
  }
  const context = {
    platform,
    realpath: options.realpath ?? realpathOfExisting,
    tempDirs: options.tempDirs ?? defaultTempDirs(),
    readText: options.readText ?? readSmallText,
    zone: { root: project.root, segments: [...project.segments, ...ZONE] },
  };
  const toolInput = input.tool_input ?? {};
  return field === undefined
    ? decideCommand(agent, toolInput.command, cwd, context)
    : decideFile(agent, toolInput[field], cwd, context);
}

/**
 * Runs the hook on its input text and says how Claude Code should be told.
 *
 * Only a call by a guarded agent can be blocked (exit code 2). Input that
 * cannot be read, or that names no guarded agent, is let through with a
 * warning, so a fault in the guard never stops the main session or the
 * `implementer`. A fault while deciding on a guarded agent's call blocks it,
 * because that is the caller the guard exists for.
 *
 * @param {string} raw The text on standard input.
 * @param {{ CLAUDE_PROJECT_DIR?: string }} [env]
 * @param {{ platform?: import("./guardPaths.mjs").Platform, realpath?: (p: string) => string, tempDirs?: string[] }} [options]
 * @returns {{ code: 0 | 2, message?: string }}
 */
export function runHook(raw, env = {}, options = {}) {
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
    const decision = decide(input, {
      projectDir: env.CLAUDE_PROJECT_DIR,
      ...options,
    });
    return "reason" in decision
      ? { code: 2, message: decision.reason }
      : { code: 0 };
  } catch (error) {
    const why = describeError(error);
    return {
      code: 2,
      message: `guardWrites could not decide on this call by ${input.agent_type} (${why}), so it blocked the call. ${INSTEAD}`,
    };
  }
}

export { READ_ONLY_AGENTS };

// The hook used to run this file directly, and a session started before the
// settings changed still does: decide its calls rather than exit 0.
if (isEntryPoint(import.meta.url)) {
  finish(runHook(await readInput(), process.env));
}
