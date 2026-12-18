// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync as realpath,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  createScratchDir,
  isScratchName,
  main,
  // @ts-expect-error The scripts are dependency-free JavaScript with JSDoc types.
} from "../agents/scratchDir.mjs";

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../agents/scratchDir.mjs",
);
const CHILD_TIMEOUT_MS = 30_000;
const SUFFIX = /^[0-9a-f]{8}$/;

const folders: string[] = [];

/** A fresh temporary folder that stands for the OS temp folder. */
function temp(): string {
  const folder = realpath(
    mkdtempSync(path.join(tmpdir(), "geolint-scratch-test-")),
  );
  folders.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

describe("isScratchName", () => {
  it.each(["issue-1612", "pr-1689", "new-issue-wait", "a", "x1"])(
    "accepts %j",
    (name) => {
      expect(isScratchName(name)).toBe(true);
    },
  );

  it.each([
    "",
    "-a",
    "a-",
    "a--b",
    "A",
    "a_b",
    "a b",
    "a/b",
    "..",
    ".",
    "a.b",
    "a$b",
    "a;b",
    "a".repeat(41),
    "~",
    "pr.md",
  ])("refuses %j", (name) => {
    expect(isScratchName(name)).toBe(false);
  });
});

describe("createScratchDir", () => {
  it("creates <temp>/geolint-agents/<name>-<random> and returns its path", () => {
    const root = temp();
    const made = createScratchDir("issue-1612", {
      tmpdir: () => root,
    });
    const parent = path.join(realpath(root), "geolint-agents");
    expect(path.dirname(made)).toBe(parent);
    expect(path.basename(made).startsWith("issue-1612-")).toBe(true);
    expect(path.basename(made).slice("issue-1612-".length)).toMatch(SUFFIX);
    expect(statSync(made).isDirectory()).toBe(true);
  });

  it.skipIf(process.platform === "win32")(
    "makes the folder private to the person",
    () => {
      const root = temp();
      const made = createScratchDir("pr-1", { tmpdir: () => root });
      expect(statSync(made).mode & 0o077).toBe(0);
    },
  );

  it("on Windows, where modes read as 0o777, accepts a folder of the person's own", () => {
    const root = temp();
    const lstat = (file: string) => {
      const found = lstatSync(file);
      return {
        isDirectory: () => found.isDirectory(),
        uid: found.uid,
        mode: 0o777,
      };
    };
    expect(() =>
      createScratchDir("pr-1", {
        tmpdir: () => root,
        platform: "win32",
        lstat,
      }),
    ).not.toThrow();
  });

  it("elsewhere, refuses a shared folder that others can write", () => {
    const root = temp();
    const lstat = (file: string) => {
      const found = lstatSync(file);
      return {
        isDirectory: () => found.isDirectory(),
        uid: found.uid,
        mode: 0o777,
      };
    };
    expect(() =>
      createScratchDir("pr-1", {
        tmpdir: () => root,
        platform: "linux",
        lstat,
      }),
    ).toThrow(/only you can write/);
  });

  it("gives two agents with the same name two different folders", () => {
    const root = temp();
    const first = createScratchDir("issue-1", {
      tmpdir: () => root,
    });
    const second = createScratchDir("issue-1", {
      tmpdir: () => root,
    });
    expect(first).not.toBe(second);
  });

  it("never reuses a folder that exists: it draws another suffix", () => {
    const root = temp();
    const suffixes = ["aaaaaaaa", "aaaaaaaa", "bbbbbbbb"];
    const random = () => suffixes.shift() as string;
    const first = createScratchDir("issue-1", {
      tmpdir: () => root,
      random,
    });
    const second = createScratchDir("issue-1", {
      tmpdir: () => root,
      random,
    });
    expect(path.basename(first)).toBe("issue-1-aaaaaaaa");
    expect(path.basename(second)).toBe("issue-1-bbbbbbbb");
  });

  it("gives up when every suffix it draws is taken", () => {
    const root = temp();
    const deps = {
      tmpdir: () => root,
      random: () => "aaaaaaaa",
      attempts: 3,
    };
    createScratchDir("issue-1", deps);
    expect(() => createScratchDir("issue-1", deps)).toThrow(
      "could not make a new folder",
    );
  });

  it("refuses a geolint-agents folder that belongs to someone else", () => {
    const root = temp();
    const deps = { tmpdir: () => root, uid: -1 };
    createScratchDir("a", { tmpdir: () => root });
    expect(() => createScratchDir("a", deps)).toThrow("not your own folder");
  });

  it("refuses a geolint-agents that is a link", () => {
    const root = temp();
    const elsewhere = temp();
    symlinkSync(elsewhere, path.join(realpath(root), "geolint-agents"));
    expect(() => createScratchDir("a", { tmpdir: () => root })).toThrow(
      "not your own folder",
    );
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it("removes the folder it made when the check afterwards refuses it", () => {
    const root = temp();
    const real = realpath(root);
    const lstat = (file: string) => {
      const found = lstatSync(file);
      return path.dirname(file) === path.join(real, "geolint-agents")
        ? { isDirectory: () => false, uid: found.uid, mode: found.mode }
        : found;
    };
    expect(() =>
      createScratchDir("issue-1", {
        tmpdir: () => root,
        uid: lstatSync(root).uid,
        lstat,
      }),
    ).toThrow("not a folder of your own");
    expect(readdirSync(path.join(real, "geolint-agents"))).toEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "refuses a folder made for another user",
    () => {
      const root = temp();
      const real = realpath(root);
      const lstat = (file: string) => {
        const found = lstatSync(file);
        return path.dirname(file) === path.join(real, "geolint-agents")
          ? { isDirectory: () => true, uid: found.uid + 1, mode: found.mode }
          : found;
      };
      expect(() =>
        createScratchDir("issue-1", { tmpdir: () => root, lstat }),
      ).toThrow("not a folder of your own");
      expect(readdirSync(path.join(real, "geolint-agents"))).toEqual([]);
    },
  );

  it("never follows a link planted at the folder's own name", () => {
    const root = temp();
    const elsewhere = temp();
    const deps = { tmpdir: () => root, random: () => "aaaaaaaa", attempts: 1 };
    createScratchDir("seed", deps);
    symlinkSync(
      elsewhere,
      path.join(root, "geolint-agents", "issue-1-aaaaaaaa"),
    );
    expect(() => createScratchDir("issue-1", deps)).toThrow(
      "could not make a new folder",
    );
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it("moves on when another process made the chosen folder first", () => {
    const root = temp();
    const parent = path.join(root, "geolint-agents");
    mkdirSync(parent);
    mkdirSync(path.join(parent, "issue-1-aaaaaaaa"));
    const suffixes = ["aaaaaaaa", "cccccccc"];
    const made = createScratchDir("issue-1", {
      tmpdir: () => root,
      random: () => suffixes.shift() as string,
    });
    expect(path.basename(made)).toBe("issue-1-cccccccc");
    expect(readdirSync(path.join(parent, "issue-1-aaaaaaaa"))).toEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "refuses a geolint-agents that others can write",
    () => {
      const root = temp();
      createScratchDir("a", { tmpdir: () => root });
      chmodSync(path.join(root, "geolint-agents"), 0o777);
      expect(() => createScratchDir("a", { tmpdir: () => root })).toThrow(
        "not your own folder",
      );
    },
  );

  it("refuses a name that is not a plain lower-case word list", () => {
    const root = temp();
    expect(() => createScratchDir("../x", { tmpdir: () => root })).toThrow(
      "name must be",
    );
  });
});

describe("main", () => {
  it("prints the new folder's path and exits 0", () => {
    const root = temp();
    const lines: string[] = [];
    const code = main(["issue-3"], {
      tmpdir: () => root,
      log: (line: string) => lines.push(line),
    });
    expect(code).toBe(0);
    expect(lines).toHaveLength(1);
    expect(existsSync(lines[0] as string)).toBe(true);
  });

  it.each([[[]], [["a", "b"]], [["BAD"]]])(
    "prints usage and exits 2 for %j",
    (args) => {
      const errors: string[] = [];
      const code = main(args, {
        tmpdir: () => temp(),
        error: (line: string) => errors.push(line),
      });
      expect(code).toBe(2);
      expect(errors.join("\n")).toContain(
        "usage: node scripts/agents/scratchDir.mjs",
      );
    },
  );
});

describe("the command line", () => {
  it("prints a folder under the temp folder's geolint-agents and exits 0", () => {
    const root = temp();
    const result = spawnSync(process.execPath, [SCRIPT, "pr-9"], {
      encoding: "utf8",
      timeout: CHILD_TIMEOUT_MS,
      env: { ...process.env, TMPDIR: root, TMP: root, TEMP: root },
    });
    expect(result.status).toBe(0);
    const printed = result.stdout.trim();
    expect(path.basename(path.dirname(printed))).toBe("geolint-agents");
    expect(statSync(printed).isDirectory()).toBe(true);
  });

  it("exits 2 for a bad name, and makes nothing", () => {
    const root = temp();
    const result = spawnSync(process.execPath, [SCRIPT, "../x"], {
      encoding: "utf8",
      timeout: CHILD_TIMEOUT_MS,
      env: { ...process.env, TMPDIR: root, TMP: root, TEMP: root },
    });
    expect(result.status).toBe(2);
    expect(readdirSync(root)).toEqual([]);
  });
});
