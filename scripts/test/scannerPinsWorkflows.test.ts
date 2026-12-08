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

function raw(file: string): string {
  return readFileSync(path.join(REPO, ".github/workflows", file), "utf8");
}

/** A workflow's lines with comments removed, so checks see only what runs. */
function code(file: string): string {
  return raw(file)
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
}

/** Every value given to a `version:` input in the workflow. */
function versions(source: string): string[] {
  return [...source.matchAll(/^\s+version:\s*(\S+)\s*$/gm)].map(
    (m) => m[1] ?? "",
  );
}

const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
const SHA = /^[0-9a-f]{40}$/;

describe(".github/workflows/zizmor.yml", () => {
  const source = code("zizmor.yml");
  const actionUses = [
    ...source.matchAll(/uses:\s*zizmorcore\/zizmor-action@(\S+)/g),
  ];

  it("runs the zizmor action pinned by commit SHA in both jobs", () => {
    expect(actionUses).toHaveLength(2);
    for (const use of actionUses) {
      expect(use[1]).toMatch(SHA);
    }
  });

  it("names one exact zizmor version for each run, never latest or missing", () => {
    const found = versions(source);
    expect(found).toHaveLength(actionUses.length);
    for (const version of found) {
      expect(version).toMatch(EXACT_VERSION);
    }
    expect(new Set(found).size).toBe(1);
  });
});

describe("the TruffleHog scanner pin", () => {
  const source = code("secret-scan.yml");
  const dockerfile = readFileSync(
    path.join(REPO, ".github/trufflehog/Dockerfile"),
    "utf8",
  );
  const from = dockerfile.split("\n").filter((line) => /^\s*FROM\s/.test(line));

  it("is one image line in a Dockerfile, by exact tag and digest, never latest", () => {
    expect(from).toHaveLength(1);
    expect(from[0]).toMatch(
      /^FROM ghcr\.io\/trufflesecurity\/trufflehog:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/,
    );
  });

  it("is the only place the workflow gets the scanner from", () => {
    expect(source).not.toMatch(/trufflesecurity\/trufflehog/);
    expect(source).not.toMatch(/^\s+version:/m);
    expect(source).toContain(".github/trufflehog/Dockerfile");
  });

  it("is kept current by one Dependabot docker entry", () => {
    const dependabot = readFileSync(
      path.join(REPO, ".github/dependabot.yml"),
      "utf8",
    );
    expect(dependabot).toMatch(
      /package-ecosystem:\s*"docker"\s+directory:\s*"\/\.github\/trufflehog"/,
    );
  });

  it("passes the pull request's commits through the environment, not into the script", () => {
    const run = source.slice(source.indexOf("docker run"));
    expect(run).not.toContain("${{");
    expect(source).toMatch(
      /BASE:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha/,
    );
    expect(source).toMatch(
      /HEAD:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha/,
    );
  });

  it("still reports verified results only", () => {
    expect(source).toContain("--results=verified");
  });
});

describe(".github/workflows/scorecard.yml", () => {
  it("takes the cache token away from the job", () => {
    expect(code("scorecard.yml")).toMatch(/^cache-mode:\s*none$/m);
  });
});
