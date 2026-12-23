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
  it("makes an install wait one day for a new release, except the project's own packages", () => {
    const settings = read("pnpm-workspace.yaml");
    expect(settings).toMatch(/^minimumReleaseAge: 1440$/m);
    expect(settings).toMatch(
      /^minimumReleaseAgeExclude:\n {2}- "@mapcairn\/\*"$/m,
    );
  });

  it("makes Dependabot wait the same day, so its updates install", () => {
    expect(read(".github/dependabot.yml")).toMatch(
      /cooldown:\n {6}default-days: 1\n {6}exclude:\n {8}- "@mapcairn\/\*"$/m,
    );
  });

  it("leaves the zizmor dependabot-cooldown audit off", () => {
    expect(read(".github/zizmor.yml")).toMatch(
      /dependabot-cooldown:\s*\n\s*disable: true/,
    );
  });
});
