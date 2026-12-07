// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

type Section = (typeof SECTIONS)[number];

type Manifest = Partial<Record<Section, Record<string, string>>>;

/** A semver prerelease carries a hyphen after the core version. */
const PRERELEASE = /^\d+\.\d+\.\d+-/;

function read(file: string): string {
  return readFileSync(path.join(REPO, file), "utf8");
}

describe("third-party dependency ranges", () => {
  const manifest = JSON.parse(read("package.json")) as Manifest;

  it("uses a caret range, except a prerelease, which stays an exact version", () => {
    const wrong = SECTIONS.flatMap((section) =>
      Object.entries(manifest[section] ?? {})
        .filter(([, range]) =>
          PRERELEASE.test(range)
            ? /^[\^~]/.test(range)
            : !range.startsWith("^"),
        )
        .map(([name, range]) => `${section}: ${name}@${range}`),
    );
    expect(wrong).toEqual([]);
  });
});

describe("the package manager", () => {
  const manifest = JSON.parse(read("package.json")) as {
    packageManager?: string;
    trustedDependencies?: string[];
    engines?: Record<string, string>;
  };

  it("is Bun, pinned in package.json and in .bun-version", () => {
    const version = /^bun@(\d+\.\d+\.\d+)$/.exec(manifest.packageManager ?? "");
    expect(version?.[1]).toBeDefined();
    expect(read(".bun-version").trim()).toBe(version?.[1]);
  });

  it("asks for Node and for no package manager in engines", () => {
    expect(Object.keys(manifest.engines ?? {})).toEqual(["node"]);
  });

  it("lets only lefthook run a dependency's install script", () => {
    expect(manifest.trustedDependencies).toEqual(["lefthook"]);
  });

  it("names the linker in bunfig.toml", () => {
    expect(read("bunfig.toml")).toMatch(/^linker = "hoisted"$/m);
  });

  it("leaves no lockfile or settings file of another package manager", () => {
    for (const file of [
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "package-lock.json",
      "yarn.lock",
      "bun.lockb",
    ]) {
      expect(existsSync(path.join(REPO, file)), file).toBe(false);
    }
    expect(existsSync(path.join(REPO, "bun.lock"))).toBe(true);
  });

  it("is the Dependabot ecosystem, without the option Bun does not support", () => {
    const config = read(".github/dependabot.yml");
    expect(config).toMatch(/package-ecosystem: "bun"/);
    expect(config).not.toMatch(/package-ecosystem: "npm"/);
    expect(config).not.toMatch(/^\s*versioning-strategy:/m);
  });
});

describe("the workflows' use of Bun", () => {
  const workflows = [
    ".github/workflows/ci.yml",
    ".github/workflows/release.yml",
  ].map((file) => ({ file, text: read(file) }));

  it("installs the locked tree without running dependency scripts, every time", () => {
    for (const { file, text } of workflows) {
      const installs = [...text.matchAll(/run: (bun install[^\n]*)/g)];
      expect(installs.length, file).toBeGreaterThan(0);
      for (const install of installs) {
        expect(install[1], file).toContain("--frozen-lockfile");
        expect(install[1], file).toContain("--ignore-scripts");
      }
    }
  });

  it("sets Bun up from an action pinned by commit and reads the version from .bun-version", () => {
    for (const { file, text } of workflows) {
      const uses = [...text.matchAll(/uses: (oven-sh\/setup-bun@\S+)/g)];
      expect(uses.length, file).toBeGreaterThan(0);
      for (const use of uses) {
        expect(use[1], file).toMatch(/@[0-9a-f]{40}$/);
      }
      expect(text, file).toContain("bun-version-file: .bun-version");
    }
  });

  it("runs no pnpm command", () => {
    for (const { file, text } of workflows) {
      expect(text, file).not.toMatch(/\bpnpm\b/);
    }
  });

  it("runs the tests through the script, not Bun's own test runner", () => {
    for (const { file, text } of workflows) {
      expect(text, file).not.toMatch(/run: bun test\b/);
    }
  });
});
