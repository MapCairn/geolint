// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

/**
 * The credential files Claude Code's file tools must not read: npm tokens,
 * `.env` files, SSH keys, git's stored passwords and the `gh` login, in the
 * places macOS, Linux and Windows keep them.
 */
const CREDENTIAL_READ_RULES = [
  "Read(//**/.env)",
  "Read(//**/.env.*)",
  "Read(//**/.npmrc)",
  "Read(~/.ssh/**)",
  "Read(~/.git-credentials)",
  "Read(~/.netrc)",
  "Read(~/_netrc)",
  "Read(~/.config/gh/**)",
  "Read(~/AppData/Roaming/GitHub CLI/**)",
];

/** A rule for any file of that name: `Read(//**\/<name>)`. */
const ANYWHERE = /^Read\(\/\/\*\*\/([^/*]+)(\*)?\)$/;

/** A rule for a file or folder in the home folder: `Read(~/<path>)` or `Read(~/<path>/**)`. */
const IN_HOME = /^Read\(~\/([^*]+?)(\/\*\*)?\)$/;

const settings = JSON.parse(
  readFileSync(path.join(REPO, ".claude/settings.json"), "utf8"),
) as { permissions: { deny: string[] } };

const readRules = settings.permissions.deny.filter((rule) =>
  rule.startsWith("Read("),
);

/** The repository's tracked files, as paths from its root with `/` separators. */
function trackedFiles(): string[] {
  return execFileSync("git", ["ls-files", "-z"], {
    cwd: REPO,
    encoding: "utf8",
  })
    .split("\0")
    .filter((file) => file !== "");
}

/**
 * Whether a rule of one of the two shapes above names a tracked file. A
 * home-folder rule reaches a tracked file only when the repository sits in
 * that folder, so it is compared with the repository's own path.
 */
function blocks(rule: string, file: string): boolean {
  const anywhere = ANYWHERE.exec(rule);
  if (anywhere) {
    const name = path.posix.basename(file);
    const [, stem = "", star] = anywhere;
    return star === undefined ? name === stem : name.startsWith(stem);
  }
  const home = IN_HOME.exec(rule);
  const inside = home?.[1] ?? "";
  return path.join(REPO, file).split(path.sep).join("/").includes(`/${inside}`);
}

describe("the deny rules that keep agents from reading credential files", () => {
  it.each(CREDENTIAL_READ_RULES)("denies %s", (rule) => {
    expect(settings.permissions.deny).toContain(rule);
  });

  it("writes every Read rule in a shape the checks below understand", () => {
    const unknown = readRules.filter(
      (rule) => !ANYWHERE.test(rule) && !IN_HOME.test(rule),
    );
    expect(unknown).toEqual([]);
  });

  it("has no Grep or Glob path rule, which Claude Code accepts but never matches", () => {
    const dead = settings.permissions.deny.filter((rule) =>
      /^(Grep|Glob)\(/.test(rule),
    );
    expect(dead).toEqual([]);
  });

  it("blocks no file in the repository", () => {
    const files = trackedFiles();
    expect(files.length).toBeGreaterThan(0);
    const blocked = readRules.flatMap((rule) =>
      files
        .filter((file) => blocks(rule, file))
        .map((file) => `${rule} ${file}`),
    );
    expect(blocked).toEqual([]);
  });

  it.each([
    ["Read(//**/.env)", "app/.env", true],
    ["Read(//**/.env)", "app/.envrc", false],
    ["Read(//**/.env.*)", ".env.local", true],
    ["Read(~/.ssh/**)", "README.md", false],
    ["Read(~/.ssh/**)", "keys/.ssh/id", true],
    ["Read(//**/.npmrc)", "pkg/.npmrc", true],
    ["Read(//**/.npmrc)", "docs/npmrc.md", false],
  ])("models %s on %s as %s", (rule, file, expected) => {
    expect(blocks(rule, file)).toBe(expected);
  });
});
