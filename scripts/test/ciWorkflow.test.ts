// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
 * The CI workflow shares its pnpm and Node setup through one local composite
 * action, so each pin is bumped in one place, and it cancels superseded runs
 * on pull requests only.
 */

const REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const SETUP_ACTION = ".github/actions/setup/action.yml";
const SETUP_USE = "uses: $/.github/actions/setup";
const FULL_SHA_PIN = /uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+/;

function read(file: string): string {
  return readFileSync(path.join(REPO, file), "utf8");
}

const workflow = read(".github/workflows/ci.yml");
/** Each job's text, keyed by its id. */
const jobs = new Map<string, string>(
  workflow
    .slice(workflow.indexOf("\njobs:\n"))
    .split(/\n {2}(?=[a-z0-9-]+:\n)/)
    .slice(1)
    .map((text) => [text.slice(0, text.indexOf(":")), text]),
);

describe("the composite setup action", () => {
  it("exists", () => {
    expect(existsSync(path.join(REPO, SETUP_ACTION))).toBe(true);
  });

  it("is a composite action", () => {
    expect(read(SETUP_ACTION)).toContain('using: "composite"');
  });

  it("pins the pnpm and Node actions to a full commit", () => {
    const uses = read(SETUP_ACTION)
      .split("\n")
      .filter((line) => line.includes("uses:"));
    expect(uses).toHaveLength(2);
    for (const line of uses) {
      expect(line).toMatch(FULL_SHA_PIN);
    }
  });

  it("keeps the dependency cache settings", () => {
    const action = read(SETUP_ACTION);
    expect(action).toContain("cache: pnpm");
    expect(action).toContain("cache-dependency-path: pnpm-lock.yaml");
  });
});

describe("the CI jobs", () => {
  it("finds the five jobs", () => {
    expect([...jobs.keys()]).toEqual([
      "build",
      "portable",
      "node",
      "signatures",
      "pack",
    ]);
  });

  it.each([...jobs.keys()])("%s sets up through the composite action", (id) => {
    const job = jobs.get(id) ?? "";
    expect(job).toContain(SETUP_USE);
    expect(job).not.toContain("pnpm/action-setup");
    expect(job).not.toContain("actions/setup-node");
  });

  it.each([...jobs.keys()])(
    "%s checks out without keeping credentials, before the action",
    (id) => {
      const job = jobs.get(id) ?? "";
      expect(job).toMatch(FULL_SHA_PIN);
      expect(job).toContain("persist-credentials: false");
      expect(job.indexOf("actions/checkout")).toBeLessThan(
        job.indexOf(SETUP_USE),
      );
    },
  );

  it("tests every supported Node release on the node job", () => {
    const job = jobs.get("node") ?? "";
    expect(job).toContain("node: [24, 26]");
    expect(job).toContain("node-version: ${{ matrix.node }}");
  });

  it("requires Node 24 or newer, the oldest supported LTS", () => {
    const { engines } = JSON.parse(read("package.json")) as {
      engines: { node: string };
    };
    expect(engines.node).toBe(">=24");
  });
});

describe("concurrency", () => {
  it("cancels superseded runs on pull requests only", () => {
    expect(workflow).toContain(
      "cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
    );
  });
});

describe("Dependabot", () => {
  it("covers the composite action's folder in the github-actions ecosystem", () => {
    const config = read(".github/dependabot.yml");
    const block = config.slice(
      config.indexOf('package-ecosystem: "github-actions"'),
    );
    expect(block.slice(0, block.indexOf("package-ecosystem", 10))).toContain(
      "/.github/actions/setup",
    );
  });
});
