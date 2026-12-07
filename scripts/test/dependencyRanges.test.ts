// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { readFileSync } from "node:fs";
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

describe("the package age rule", () => {
  it("is off in pnpm-workspace.yaml", () => {
    const settings = read("pnpm-workspace.yaml");
    expect(settings).toMatch(/^minimumReleaseAge: 0$/m);
    expect(settings).not.toMatch(/minimumReleaseAgeStrict/);
  });

  it("sets no Dependabot cooldown", () => {
    expect(read(".github/dependabot.yml")).not.toMatch(/cooldown/);
  });

  it("is not stated in AGENTS.md, the skills or the pack-and-install check", () => {
    expect(read("AGENTS.md")).not.toMatch(
      /minimumReleaseAge|published less than/,
    );
    expect(read(".claude/skills/review-security/SKILL.md")).not.toMatch(
      /days old/,
    );
    expect(read("scripts/smoke.mjs")).not.toMatch(
      /MIN_RELEASE_AGE|min-release-age/,
    );
  });

  it("is not described as a number of days in a guide", () => {
    expect(read("docs/guides/personal-preferences.md")).not.toMatch(
      /\b\d+-day rule for packages/,
    );
  });

  it("leaves the zizmor dependabot-cooldown audit off", () => {
    expect(read(".github/zizmor.yml")).toMatch(
      /dependabot-cooldown:\s*\n\s*disable: true/,
    );
  });
});
