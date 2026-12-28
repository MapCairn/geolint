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

const DEPENDABOT = readFileSync(
  path.join(REPO, ".github/dependabot.yml"),
  "utf8",
);

describe(".github/dependabot.yml", () => {
  it("points only the github-actions ecosystem at .github, where GitHub rejects every other update", () => {
    const entries = DEPENDABOT.split(/^ {2}- package-ecosystem:/m).slice(1);
    const rejected = entries.filter(
      (entry) =>
        !/^\s*"github-actions"/.test(entry) &&
        /^\s+(?:directory:|-)\s*"\/\.github/m.test(entry),
    );
    expect(entries.length).toBeGreaterThan(1);
    expect(rejected).toEqual([]);
  });
});

describe("the TruffleHog scanner pin", () => {
  const source = code("secret-scan.yml");
  const dockerfile = readFileSync(
    path.join(REPO, "scanners/trufflehog/Dockerfile"),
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
    expect(source).toContain("scanners/trufflehog/Dockerfile");
  });

  it("is kept current by one Dependabot docker entry", () => {
    expect(DEPENDABOT).toMatch(
      /package-ecosystem:\s*"docker"\s+directory:\s*"\/scanners\/trufflehog"/,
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

describe("the zizmor scanner pin", () => {
  const source = code("zizmor.yml");
  const dockerfile = readFileSync(
    path.join(REPO, "scanners/zizmor/Dockerfile"),
    "utf8",
  );
  const from = dockerfile.split("\n").filter((line) => /^\s*FROM\s/.test(line));

  it("is one image line in a Dockerfile, by exact tag and digest, never latest", () => {
    expect(from).toHaveLength(1);
    expect(from[0]).toMatch(
      /^FROM ghcr\.io\/zizmorcore\/zizmor:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/,
    );
  });

  it("is the only place the workflow gets the scanner from, in both jobs", () => {
    expect(source).not.toMatch(/zizmorcore\/zizmor/);
    expect(source).not.toMatch(/^\s+version:/m);
    expect(source.match(/p' scanners\/zizmor\/Dockerfile >>/g)).toHaveLength(2);
  });

  it("is kept current by one Dependabot docker entry", () => {
    expect(DEPENDABOT).toMatch(
      /package-ecosystem:\s*"docker"\s+directory:\s*"\/scanners\/zizmor"/,
    );
  });

  it("lints again when the pinned image changes", () => {
    expect(source).toMatch(/^\s+- "scanners\/zizmor\/Dockerfile"$/m);
  });

  it("keeps the default persona and uploads the SARIF results from the report job", () => {
    expect(source.match(/--persona=regular/g)).toHaveLength(2);
    expect(source).toContain("--format=github");
    expect(source).toContain("--format=sarif");
    expect(source).toMatch(/upload-sarif@[0-9a-f]{40}/);
  });
});

describe(".github/workflows/scorecard.yml", () => {
  it("takes the cache token away from the job", () => {
    expect(code("scorecard.yml")).toMatch(/^cache-mode:\s*none$/m);
  });
});
