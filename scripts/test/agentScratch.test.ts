// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const HELPER = "scripts/agents/scratchDir.mjs";

function read(file: string): string {
  return readFileSync(path.join(REPO, file), "utf8");
}

/** Every skill and agent source, and the process guide, as [path, text]. */
function sources(): [string, string][] {
  const skills = readdirSync(path.join(REPO, ".claude/skills")).map(
    (name) => `.claude/skills/${name}/SKILL.md`,
  );
  const agents = readdirSync(path.join(REPO, ".claude/agents")).map(
    (name) => `.claude/agents/${name}`,
  );
  return [...skills, ...agents, "docs/guides/working-with-agents.md"].map(
    (file) => [file, read(file)],
  );
}

describe("each agent's scratch files", () => {
  it.each([
    ".claude/skills/pick-up-issue/SKILL.md",
    ".claude/skills/land-pr/SKILL.md",
    ".claude/skills/create-issue/SKILL.md",
    ".claude/agents/implementer.md",
    "docs/guides/working-with-agents.md",
  ])("%s names the scratch folder helper", (file) => {
    expect(read(file)).toContain(HELPER);
  });

  it("names no fixed file for a body or comment: every --body-file is a placeholder", () => {
    const fixed: string[] = [];
    for (const [file, text] of sources()) {
      for (const match of text.matchAll(/--body-file\s+(\S+)/g)) {
        if (!(match[1] ?? "").startsWith("<")) {
          fixed.push(`${file}: ${match[0]}`);
        }
      }
    }
    expect(fixed).toEqual([]);
  });

  it("tells the agent never to reuse a shared file name", () => {
    expect(read(".claude/skills/land-pr/SKILL.md")).toMatch(
      /never reuse a shared file name/i,
    );
  });
});

describe("waiting for CI", () => {
  it.each([
    ".claude/skills/land-pr/SKILL.md",
    ".claude/skills/pick-up-issue/SKILL.md",
    ".claude/agents/implementer.md",
    "docs/guides/working-with-agents.md",
  ])("%s names the wait script", (file) => {
    expect(read(file)).toContain("scripts/agents/waitForChecks.mjs");
  });
});
