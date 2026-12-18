// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cpuMilliseconds } from "../../src/testing/cpuTime.js";
// @ts-expect-error The scripts are dependency-free JavaScript with JSDoc types.
import { runHookSafely } from "../agents/guardHook.mjs";
import {
  decide,
  READ_ONLY_AGENTS,
  runHook,
  // @ts-expect-error The scripts are dependency-free JavaScript with JSDoc types.
} from "../agents/guardWrites.mjs";

/** Thrown values whose description itself throws, as a hostile or broken module could throw. */
const UNDESCRIBABLE: [string, () => unknown][] = [
  ["a value with a null prototype", () => Object.create(null)],
  [
    "a value whose toString throws",
    () => ({
      toString() {
        throw new Error("no text");
      },
    }),
  ],
  [
    "an Error whose message getter throws",
    () =>
      Object.defineProperty(new Error(), "message", {
        get() {
          throw new Error("no message");
        },
      }),
  ],
];

const REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

/** Spawning node can be slow while coverage runs in parallel. */
const CHILD_TIMEOUT_MS = 30_000;

type Platform = "linux" | "darwin" | "win32";

interface Decision {
  allow: boolean;
  reason?: string;
}

interface Place {
  platform: Platform;
  root: string;
}

const LINUX: Place = { platform: "linux", root: "/home/dev/geolint" };
const MAC: Place = { platform: "darwin", root: "/Users/dev/geolint" };
const WINDOWS: Place = { platform: "win32", root: "C:\\Users\\dev\\geolint" };

interface Options {
  agent?: string | undefined;
  cwd?: string;
  place?: Place;
  realpath?: (p: string) => string;
  tempDirs?: string[];
}

function call(
  toolName: string,
  toolInput: Record<string, unknown>,
  options: Options = {},
): Decision {
  const place = options.place ?? LINUX;
  const agent = "agent" in options ? options.agent : "fresh-eyes-reviewer";
  return decide(
    {
      tool_name: toolName,
      tool_input: toolInput,
      cwd: options.cwd ?? place.root,
      ...(agent === undefined ? {} : { agent_type: agent }),
    },
    {
      projectDir: place.root,
      platform: place.platform,
      realpath: options.realpath ?? ((p: string) => p),
      tempDirs: options.tempDirs ?? ["/tmp"],
    },
  );
}

function edit(filePath: unknown, options: Options = {}): Decision {
  return call("Edit", { file_path: filePath }, options);
}

function bash(command: string, options: Options = {}): Decision {
  return call("Bash", { command }, options);
}

/** A worktree folder inside the project, as a person on that system writes it. */
function worktree(place: Place, name = "review-12"): string {
  const sep = place.platform === "win32" ? "\\" : "/";
  return [place.root, ".claude", "worktrees", name].join(sep);
}

describe("which agents the guard covers", () => {
  it("names the four read-only reviewers and not the implementer", () => {
    expect([...READ_ONLY_AGENTS].sort()).toEqual([
      "fresh-eyes-reviewer",
      "lean-reviewer",
      "security-reviewer",
      "test-reviewer",
    ]);
  });

  it.each([
    ["the main session", undefined],
    ["the implementer", "implementer"],
    ["an agent the guard does not list", "ui-verifier"],
  ])("never blocks %s", (_name, agent) => {
    expect(edit("/etc/hosts", { agent }).allow).toBe(true);
    expect(bash("git push", { agent }).allow).toBe(true);
    expect(bash("rm -rf /home/dev", { agent }).allow).toBe(true);
  });

  it.each(READ_ONLY_AGENTS as string[])(
    "blocks %s outside a worktree",
    (agent) => {
      expect(edit("/home/dev/geolint/AGENTS.md", { agent }).allow).toBe(false);
      expect(bash("git commit -m x", { agent }).allow).toBe(false);
    },
  );

  it("leaves tools that do not write alone", () => {
    expect(call("Read", { file_path: "/etc/hosts" }).allow).toBe(true);
    expect(call("Grep", { pattern: "x" }).allow).toBe(true);
  });
});

describe("Edit, Write and NotebookEdit path check", () => {
  it.each([
    [
      "Linux absolute",
      LINUX,
      "/home/dev/geolint/.claude/worktrees/review-12/src/a.ts",
    ],
    [
      "macOS absolute",
      MAC,
      "/Users/dev/geolint/.claude/worktrees/review-12/src/a.ts",
    ],
    [
      "Windows backslashes",
      WINDOWS,
      "C:\\Users\\dev\\geolint\\.claude\\worktrees\\review-12\\src\\a.ts",
    ],
    [
      "Windows forward slashes",
      WINDOWS,
      "C:/Users/dev/geolint/.claude/worktrees/review-12/src/a.ts",
    ],
    [
      "Windows lower-case drive",
      WINDOWS,
      "c:\\Users\\dev\\geolint\\.claude\\worktrees\\review-12\\a.ts",
    ],
    [
      "Windows mixed separators",
      WINDOWS,
      "C:\\Users\\dev/geolint\\.claude/worktrees\\review-12/a.ts",
    ],
    [
      "Windows Git Bash form",
      WINDOWS,
      "/c/Users/dev/geolint/.claude/worktrees/review-12/a.ts",
    ],
    [
      "Windows extended-length prefix",
      WINDOWS,
      "\\\\?\\C:\\Users\\dev\\geolint\\.claude\\worktrees\\review-12\\a.ts",
    ],
    [
      "Windows paths ignore case",
      WINDOWS,
      "C:\\USERS\\DEV\\GEOLINT\\.Claude\\Worktrees\\review-12\\a.ts",
    ],
    [
      "macOS paths ignore case",
      MAC,
      "/users/dev/Geolint/.CLAUDE/Worktrees/review-12/a.ts",
    ],
    [
      "doubled and dotted segments",
      LINUX,
      "/home/dev/geolint/./.claude//worktrees/review-12/./src/a.ts",
    ],
    [
      "a dot-dot that stays inside",
      LINUX,
      "/home/dev/geolint/.claude/worktrees/review-12/src/../a.ts",
    ],
    [
      "a relative path from the project root",
      LINUX,
      ".claude/worktrees/review-12/a.ts",
    ],
  ] as [string, Place, string][])("allows %s", (_name, place, filePath) => {
    expect(edit(filePath, { place }).allow).toBe(true);
  });

  it("resolves a relative path against the working directory", () => {
    const place = LINUX;
    const cwd = worktree(place);
    expect(edit("src/a.ts", { place, cwd }).allow).toBe(true);
    expect(edit("../../../AGENTS.md", { place, cwd }).allow).toBe(false);
  });

  it.each([
    ["a file in the project", LINUX, "/home/dev/geolint/AGENTS.md"],
    [
      "a file in the project on macOS",
      MAC,
      "/Users/dev/geolint/src/engine/a.ts",
    ],
    [
      "a file in the project on Windows",
      WINDOWS,
      "C:\\Users\\dev\\geolint\\AGENTS.md",
    ],
    [
      "the worktrees folder itself",
      LINUX,
      "/home/dev/geolint/.claude/worktrees",
    ],
    [
      "a worktree folder itself",
      LINUX,
      "/home/dev/geolint/.claude/worktrees/review-12",
    ],
    ["a settings file", LINUX, "/home/dev/geolint/.claude/settings.json"],
    [
      "a dot-dot that leaves the worktrees folder",
      LINUX,
      "/home/dev/geolint/.claude/worktrees/review-12/../../../AGENTS.md",
    ],
    [
      "a dot-dot sitting next to the folder",
      LINUX,
      "/home/dev/geolint/.claude/worktrees/../AGENTS.md",
    ],
    [
      "a Windows dot-dot",
      WINDOWS,
      "C:\\Users\\dev\\geolint\\.claude\\worktrees\\..\\AGENTS.md",
    ],
    [
      "a Windows dot-dot past the drive root",
      WINDOWS,
      "C:\\..\\..\\Users\\dev\\geolint\\AGENTS.md",
    ],
    [
      "another drive",
      WINDOWS,
      "D:\\geolint\\.claude\\worktrees\\review-12\\a.ts",
    ],
    [
      "another project's worktree",
      LINUX,
      "/home/dev/other/.claude/worktrees/review-12/a.ts",
    ],
    [
      "a similar folder name",
      LINUX,
      "/home/dev/geolint/.claude/worktrees-old/review-12/a.ts",
    ],
    [
      "a worktrees folder one level down",
      LINUX,
      "/home/dev/geolint/src/.claude/worktrees/review-12/a.ts",
    ],
    ["a system file", LINUX, "/etc/hosts"],
    ["a temporary file", LINUX, "/tmp/scratch.ts"],
    ["a home-relative path", LINUX, "~/.claude/worktrees/review-12/a.ts"],
    ["a variable path", LINUX, "$HOME/.claude/worktrees/review-12/a.ts"],
    ["a relative path from the project root", LINUX, "AGENTS.md"],
    [
      "Linux paths are case-sensitive",
      LINUX,
      "/home/dev/geolint/.CLAUDE/Worktrees/review-12/a.ts",
    ],
    [
      "a Windows Git Bash path on another system",
      LINUX,
      "/c/Users/dev/geolint/.claude/worktrees/review-12/a.ts",
    ],
  ] as [string, Place, string][])("blocks %s", (_name, place, filePath) => {
    const decision = edit(filePath, { place });
    expect(decision.allow).toBe(false);
    expect(decision.reason).toMatch(/\.claude\/worktrees/);
  });

  it.each([undefined, null, "", 12, {}])(
    "blocks a missing or odd path (%j)",
    (value) => {
      expect(edit(value).allow).toBe(false);
    },
  );

  it("checks Write, MultiEdit and NotebookEdit the same way", () => {
    const inside = ".claude/worktrees/review-12/a.ts";
    expect(call("Write", { file_path: inside }).allow).toBe(true);
    expect(call("Write", { file_path: "AGENTS.md" }).allow).toBe(false);
    expect(call("MultiEdit", { file_path: "AGENTS.md" }).allow).toBe(false);
    expect(call("NotebookEdit", { notebook_path: inside }).allow).toBe(true);
    expect(call("NotebookEdit", { notebook_path: "a.ipynb" }).allow).toBe(
      false,
    );
  });

  it("follows a symbolic link out of the worktree", () => {
    const link = "/home/dev/geolint/.claude/worktrees/review-12/link";
    const realpath = (p: string) =>
      p.startsWith(link) ? p.replace(link, "/etc") : p;
    expect(edit(`${link}/hosts`, { realpath }).allow).toBe(false);
    expect(edit(`${link}/hosts`).allow).toBe(true);
  });

  it("follows a real symbolic link on this system", () => {
    const base = realpathSync.native(
      mkdtempSync(path.join(tmpdir(), "guard-")),
    );
    try {
      const inside = path.join(base, ".claude", "worktrees", "review-12");
      mkdirSync(inside, { recursive: true });
      mkdirSync(path.join(base, "outside"));
      symlinkSync(path.join(base, "outside"), path.join(inside, "link"), "dir");
      const place = { platform: process.platform as Platform, root: base };
      const decide2 = (file: string) =>
        decide(
          {
            tool_name: "Write",
            tool_input: { file_path: file },
            cwd: base,
            agent_type: "fresh-eyes-reviewer",
          },
          { projectDir: place.root, platform: place.platform },
        ) as Decision;
      expect(decide2(path.join(inside, "new.ts")).allow).toBe(true);
      expect(decide2(path.join(inside, "link", "new.ts")).allow).toBe(false);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("running the script as a hook", () => {
  const SCRIPT = path.join(REPO, "scripts/agents/guardHook.mjs");

  function hook(input: unknown, raw?: string) {
    return spawnSync(process.execPath, [SCRIPT], {
      input: raw ?? JSON.stringify(input),
      encoding: "utf8",
      cwd: REPO,
      env: { ...process.env, CLAUDE_PROJECT_DIR: REPO },
      timeout: CHILD_TIMEOUT_MS,
    });
  }

  it("blocks with exit code 2 and the reason on standard error", () => {
    const result = hook({
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "git push" },
      cwd: REPO,
      agent_type: "lean-reviewer",
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/push/);
  });

  it("allows with exit code 0 and no output", () => {
    const result = hook({
      tool_name: "Bash",
      tool_input: { command: "git status" },
      cwd: REPO,
      agent_type: "lean-reviewer",
    });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
  });

  it("does nothing for the main session", () => {
    const result = hook({
      tool_name: "Bash",
      tool_input: { command: "git push" },
      cwd: REPO,
    });
    expect(result.status).toBe(0);
  });

  it("works from a folder below the project, as the committed command runs it", () => {
    const result = spawnSync(process.execPath, [SCRIPT], {
      input: JSON.stringify({
        tool_name: "Bash",
        tool_input: { command: "rm -rf /" },
        cwd: path.join(REPO, "src/engine"),
        agent_type: "fresh-eyes-reviewer",
      }),
      encoding: "utf8",
      cwd: path.join(REPO, "src/engine"),
      env: { ...process.env, CLAUDE_PROJECT_DIR: REPO },
      timeout: CHILD_TIMEOUT_MS,
    });
    expect(result.status).toBe(2);
  });

  it("lets a call through when the input cannot be read, with a warning", () => {
    const result = hook(undefined, "not json");
    expect(result.status).toBe(0);
    expect(result.stderr).toMatch(/could not read/i);
  });
});

describe("the hook entry fails closed when the decision code will not load", () => {
  /** The guard's files, copied into a scratch project without `guardAllowlist.mjs`. */
  const COPIED = [
    "scripts/entryPoint.mjs",
    "scripts/agents/guardHook.mjs",
    "scripts/agents/guardAgents.mjs",
    "scripts/agents/guardWrites.mjs",
    "scripts/agents/guardPaths.mjs",
  ];

  function runBroken(agent: string | undefined, raw?: string) {
    const project = mkdtempSync(path.join(tmpdir(), "guard-entry-"));
    try {
      mkdirSync(path.join(project, "scripts/agents"), { recursive: true });
      for (const file of COPIED) {
        copyFileSync(path.join(REPO, file), path.join(project, file));
      }
      return spawnSync(
        process.execPath,
        [path.join(project, "scripts/agents/guardHook.mjs")],
        {
          input:
            raw ??
            JSON.stringify({
              tool_name: "Bash",
              tool_input: { command: "git push" },
              cwd: project,
              agent_type: agent,
            }),
          encoding: "utf8",
          cwd: project,
          env: { ...process.env, CLAUDE_PROJECT_DIR: project },
          timeout: CHILD_TIMEOUT_MS,
        },
      );
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  }

  it("blocks a reviewer's call with exit code 2, the reason and what to do", () => {
    const result = runBroken("lean-reviewer");
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/could not load/i);
    expect(result.stderr).toMatch(/guardAllowlist/);
    expect(result.stderr).toMatch(/lean-reviewer/);
    expect(result.stderr).toMatch(/report the change you wanted/i);
  });

  it.each([
    ["the main session", undefined],
    ["the implementer", "implementer"],
  ])("does not load the decision code, or block, for %s", (_name, agent) => {
    const result = runBroken(agent);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
  });

  it("still lets unreadable input through with a warning", () => {
    const result = runBroken(undefined, "{not json");
    expect(result.status).toBe(0);
    expect(result.stderr).toMatch(/could not read/i);
  });
});

describe("the hook entry when loading throws a value it cannot describe", () => {
  const raw = JSON.stringify({
    tool_name: "Bash",
    tool_input: { command: "git push" },
    cwd: REPO,
    agent_type: "lean-reviewer",
  });

  it.each(UNDESCRIBABLE)(
    "still blocks a reviewer's call for %s",
    async (_name, thrown) => {
      const result = await runHookSafely(
        raw,
        { CLAUDE_PROJECT_DIR: REPO },
        () => Promise.reject(thrown()),
      );
      expect(result.code).toBe(2);
      expect(result.message).toMatch(/unknown error/);
      expect(result.message).toMatch(/lean-reviewer/);
    },
  );

  it("blocks a reviewer's call when the loaded decision code rejects", async () => {
    const result = await runHookSafely(
      raw,
      { CLAUDE_PROJECT_DIR: REPO },
      async () => ({
        runHook: () => Promise.reject(new Error("decision rejected")),
      }),
    );
    expect(result.code).toBe(2);
    expect(result.message).toMatch(/decision rejected/);
  });
});

describe("the old hook command, which a running session may still have loaded", () => {
  it("still decides a reviewer's call", () => {
    const result = spawnSync(
      process.execPath,
      [path.join(REPO, "scripts/agents/guardWrites.mjs")],
      {
        input: JSON.stringify({
          tool_name: "Bash",
          tool_input: { command: "git push" },
          cwd: REPO,
          agent_type: "lean-reviewer",
        }),
        encoding: "utf8",
        cwd: REPO,
        env: { ...process.env, CLAUDE_PROJECT_DIR: REPO },
        timeout: CHILD_TIMEOUT_MS,
      },
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/push/);
  });
});

describe("the hook entry point", () => {
  const reviewer = (command: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      agent_type: "fresh-eyes-reviewer",
      tool_name: "Bash",
      tool_input: { command },
      cwd: LINUX.root,
      ...extra,
    });
  const env = { CLAUDE_PROJECT_DIR: LINUX.root };

  it.each([
    ["malformed JSON", "{not json"],
    ["empty input", ""],
    ["truncated JSON", reviewer("ls").slice(0, 20)],
    ["JSON null", "null"],
    ["a JSON array", "[]"],
    ["a JSON string", '"x"'],
    ["a JSON number", "5"],
    [
      "an agent_type that is not text",
      JSON.stringify({
        agent_type: 5,
        tool_name: "Bash",
        tool_input: { command: "rm x" },
      }),
    ],
    [
      "the main session",
      JSON.stringify({
        tool_name: "Bash",
        tool_input: { command: "git push" },
        cwd: LINUX.root,
      }),
    ],
    [
      "the implementer",
      JSON.stringify({
        agent_type: "implementer",
        tool_name: "Bash",
        tool_input: { command: "git commit -m x" },
        cwd: LINUX.root,
      }),
    ],
  ])("never blocks on %s", (_name, raw) => {
    expect(runHook(raw, env).code).toBe(0);
  });

  it("warns when the input cannot be read, so the call is not blocked silently", () => {
    expect(runHook("{not json", env).message).toMatch(/could not read/i);
  });

  it("reads input that starts with a byte order mark", () => {
    expect(runHook(`\uFEFF${reviewer("git push")}`, env).code).toBe(2);
  });

  it("refuses a reviewer's empty call without failing, and checks an edit with no working directory", () => {
    const missing = JSON.stringify({
      agent_type: "fresh-eyes-reviewer",
      tool_name: "Bash",
      tool_input: null,
    });
    const empty = runHook(missing, env);
    expect(empty.code).toBe(2);
    expect(empty.message).toMatch(/the command is empty/);
    expect(empty.message).not.toMatch(/could not decide/);
    const editCall = JSON.stringify({
      agent_type: "fresh-eyes-reviewer",
      tool_name: "Edit",
      tool_input: { file_path: "/x" },
    });
    expect(runHook(editCall, env).code).toBe(2);
  });

  it("blocks a reviewer's call when the guard itself fails", () => {
    const result = runHook(
      reviewer("ls", {
        tool_name: "Write",
        tool_input: { file_path: `${LINUX.root}/.claude/worktrees/a/b` },
      }),
      env,
      {
        realpath: () => {
          throw new Error("boom");
        },
      },
    );
    expect(result.code).toBe(2);
    expect(result.message).toMatch(/could not decide/i);
  });

  it.each(UNDESCRIBABLE)(
    "blocks a reviewer's call when the guard throws %s",
    (_name, thrown) => {
      const result = runHook(
        reviewer("ls", {
          tool_name: "Write",
          tool_input: { file_path: `${LINUX.root}/.claude/worktrees/a/b` },
        }),
        env,
        {
          realpath: () => {
            throw thrown();
          },
        },
      );
      expect(result.code).toBe(2);
      expect(result.message).toMatch(/unknown error/);
    },
  );

  it("lets another caller through when the guard itself fails", () => {
    const raw = JSON.stringify({
      tool_name: "Write",
      tool_input: { file_path: "/x" },
      cwd: LINUX.root,
    });
    const result = runHook(raw, env, {
      realpath: () => {
        throw new Error("boom");
      },
    });
    expect(result.code).toBe(0);
  });
});

/** The committed command: a path from the project folder, so it runs from any folder. */
const HOOK_COMMAND = 'node "$CLAUDE_PROJECT_DIR/scripts/agents/guardHook.mjs"';

describe("the committed hook configuration", () => {
  const settings = JSON.parse(
    readFileSync(path.join(REPO, ".claude/settings.json"), "utf8"),
  ) as {
    hooks?: {
      PreToolUse?: {
        matcher: string;
        hooks: { type: string; command: string }[];
      }[];
    };
  };

  it("runs the guard before every tool that can write", () => {
    const entry = settings.hooks?.PreToolUse?.find((candidate) =>
      candidate.hooks.some((h) => h.command === HOOK_COMMAND),
    );
    expect(entry).toBeDefined();
    const matched = (entry?.matcher ?? "").split("|");
    expect(matched).toEqual(
      expect.arrayContaining([
        "Edit",
        "Write",
        "MultiEdit",
        "NotebookEdit",
        "Bash",
      ]),
    );
    expect(entry?.hooks.every((h) => h.type === "command")).toBe(true);
  });

  it("blocks a reviewer when run exactly as the settings run it", () => {
    const command = settings.hooks?.PreToolUse?.flatMap(
      (entry) => entry.hooks,
    ).find((h) => h.command === HOOK_COMMAND)?.command;
    expect(command).toBe(HOOK_COMMAND);
    const result = spawnSync("sh", ["-c", command ?? ""], {
      input: JSON.stringify({
        tool_name: "Bash",
        tool_input: { command: "git push" },
        cwd: REPO,
        agent_type: "lean-reviewer",
      }),
      encoding: "utf8",
      cwd: REPO,
      env: { ...process.env, CLAUDE_PROJECT_DIR: REPO },
      timeout: CHILD_TIMEOUT_MS,
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/push/);
  });

  it("names agents that exist, and every reviewer has the role text saying it is enforced", () => {
    for (const agent of READ_ONLY_AGENTS as string[]) {
      const text = readFileSync(
        path.join(REPO, ".claude/agents", `${agent}.md`),
        "utf8",
      );
      expect(text, agent).toMatch(/guardWrites|hook/);
      expect(text, agent).toMatch(
        /no pipe, `;`, `&&`, redirection, `\$`, a backtick, a glob or a here-document\)\. Other tools have no hook/,
      );
    }
  });
});

describe("file paths made to be slow", () => {
  const w = ".claude/worktrees/review-12";
  const root = LINUX.root;
  /** CPU time allowed for both paths. Refusing them takes a few milliseconds; a path check that backtracks takes minutes. */
  const CPU_BUDGET_MS = 10_000;

  it("refuses a file path with thousands of segments or a huge length", () => {
    const used = cpuMilliseconds(() => {
      expect(edit(`${root}/${w}/${"a/".repeat(5000)}f`).allow).toBe(false);
      expect(edit(`${root}/${w}/${"a".repeat(1_000_000)}`).allow).toBe(false);
    });
    expect(used).toBeLessThan(CPU_BUDGET_MS);
  });

  it("refuses a short path with more segments than any real one", () => {
    expect(edit(`${root}/${w}/${"a/".repeat(300)}f`).allow).toBe(false);
  });

  it("allows a long but ordinary path", () => {
    expect(edit(`${root}/${w}/${"dir/".repeat(20)}file.ts`).allow).toBe(true);
  });
});

describe("Windows forms a review found", () => {
  const cwd = `${worktree(WINDOWS, "x")}`;
  it.each([
    ["an extended UNC path", "\\\\?\\UNC\\server\\share\\evil.txt"],
    ["a device path", "\\\\.\\pipe\\x"],
    ["a drive-relative path", "D:foo.txt"],
    ["a drive-relative dot-dot", "C:..\\..\\..\\AGENTS.md"],
    ["a short 8.3 name", "C:\\Users\\dev\\MAPCAI~1\\AGENTS.md"],
    [
      "a trailing dot on the folder",
      "C:\\Users\\dev\\geolint\\.claude\\worktrees.\\x\\a",
    ],
  ])("blocks %s from inside a worktree", (_name, file) => {
    expect(edit(file, { place: WINDOWS, cwd }).allow).toBe(false);
  });

  it("still allows a mixed-case path inside the worktree", () => {
    expect(
      edit("c:/USERS/dev/Geolint/.Claude/Worktrees/x/a", {
        place: WINDOWS,
        cwd,
      }).allow,
    ).toBe(true);
  });
});

describe("the session scratchpad", () => {
  const pad = "/tmp/claude-1000/-home-dev-geolint/0123-abc/scratchpad";
  const macPad =
    "/private/tmp/claude-501/-Users-dev-geolint/0123-abc/scratchpad";
  const w = ".claude/worktrees/review-12";

  it.each([`${pad}/probe.mjs`, `${pad}/a/b.txt`, `${pad}/a/../b.txt`])(
    "lets a reviewer write %s",
    (file) => {
      expect(edit(file).allow).toBe(true);
      expect(call("Write", { file_path: file }).allow).toBe(true);
    },
  );

  it("works with the macOS temporary folder", () => {
    const options = { place: MAC, tempDirs: ["/private/tmp"] };
    expect(edit(`${macPad}/probe.mjs`, options).allow).toBe(true);
    expect(edit(`${macPad}/../x`, options).allow).toBe(false);
  });

  it.each([
    ["the scratchpad itself", pad],
    ["a folder beside it", `${pad}/../other/x`],
    ["a dot-dot out of it", `${pad}/../x`],
    ["a dot-dot to the temporary folder", `${pad}/../../../../x`],
    [
      "a dot-dot to the project",
      `${pad}/../../../../../home/dev/geolint/AGENTS.md`,
    ],
    [
      "another folder of the session",
      "/tmp/claude-1000/-home-dev-geolint/0123-abc/other/x",
    ],
    ["a folder named like it", `${pad}-old/x`],
    ["no claude folder", "/tmp/scratchpad/x"],
    ["a claude folder without a number", "/tmp/claude/p/s/scratchpad/x"],
    [
      "a claude folder that is not under the temporary folder",
      "/tmp/x/claude-1000/p/s/scratchpad/f",
    ],
    [
      "another temporary-looking folder",
      "/var/other/claude-1000/p/s/scratchpad/f",
    ],
    ["a git folder inside it", `${pad}/repo/.git/config`],
  ])("blocks %s", (_name, file) => {
    expect(edit(file).allow).toBe(false);
  });

  it("leaves Windows blocked, because its scratchpad folder was not verified", () => {
    const file =
      "C:\\Users\\dev\\AppData\\Local\\Temp\\claude-1000\\p\\s\\scratchpad\\f";
    expect(
      edit(file, {
        place: WINDOWS,
        tempDirs: ["C:\\Users\\dev\\AppData\\Local\\Temp"],
      }).allow,
    ).toBe(false);
  });

  it("follows a symbolic link out of the scratchpad", () => {
    const link = `${pad}/link`;
    const realpath = (p: string) =>
      p.startsWith(link) ? p.replace(link, "/etc") : p;
    expect(edit(`${link}/hosts`, { realpath }).allow).toBe(false);
    expect(edit(`${pad}/plain`, { realpath }).allow).toBe(true);
  });

  it("does not let a reviewer write a git folder in a worktree either", () => {
    expect(edit(`${LINUX.root}/${w}/.git`).allow).toBe(false);
    expect(edit(`${LINUX.root}/${w}/sub/.git/config`).allow).toBe(false);
    expect(edit(`${LINUX.root}/${w}/.gitignore`).allow).toBe(true);
    expect(edit(`${LINUX.root}/${w}/.github/x.yml`).allow).toBe(true);
  });

  it("matches the scratchpad's claude folder exactly", () => {
    const shortPad = "/tmp/claude-1000/p/s/scratchpad";
    expect(edit(`${shortPad}/f`).allow).toBe(true);
    expect(edit("/tmp/claude-abc/p/s/scratchpad/f").allow).toBe(false);
    expect(edit("/tmp/claude-/p/s/scratchpad/f").allow).toBe(false);
    expect(edit("/tmp/claude-1000x/p/s/scratchpad/f").allow).toBe(false);
    expect(edit("/tmp/xclaude-1000/p/s/scratchpad/f").allow).toBe(false);
  });
});
