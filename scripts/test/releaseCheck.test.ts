// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import {
  checkRelease,
  environmentReport,
  LEFT_FOR_YOU,
  parseSourceVersion,
  registryReport,
  tagReport,
  tarballReport,
  versionReport,
  // @ts-expect-error The scripts are dependency-free JavaScript with JSDoc types.
} from "../release/check.mjs";

describe("parseSourceVersion", () => {
  it("reads the exported VERSION", () => {
    expect(parseSourceVersion('export const VERSION = "2.1.0";')).toBe("2.1.0");
  });
  it("returns undefined when there is none", () => {
    expect(parseSourceVersion("")).toBeUndefined();
  });
});

describe("versionReport", () => {
  const changelog = "## 2.1.0\n\nA fix.\n\n## 2.0.0\n\nOld.";
  it("passes when the manifest, the source and the changelog agree", () => {
    expect(
      versionReport({ manifest: "2.1.0", source: "2.1.0", changelog }).problems,
    ).toEqual([]);
  });
  it("does not print undefined for a source without VERSION", () => {
    const { problems } = versionReport({
      manifest: "2.1.0",
      source: undefined,
      changelog,
    });
    expect(problems[0]).not.toMatch(/undefined/);
  });
  it("fails on a source that differs and a changelog without the section", () => {
    const problems = versionReport({
      manifest: "2.2.0",
      source: "2.1.0",
      changelog,
    }).problems;
    expect(problems).toHaveLength(2);
  });
});

describe("tagReport", () => {
  it("fails when the tag exists locally or on the remote", () => {
    expect(
      tagReport({ version: "2.1.0", local: "v2.1.0", remote: "" }).problems,
    ).toHaveLength(1);
    expect(
      tagReport({
        version: "2.1.0",
        local: "",
        remote: "abc\trefs/tags/v2.1.0",
      }).problems,
    ).toHaveLength(1);
  });
  it("passes when neither has it, and says so when the remote could not be read", () => {
    expect(
      tagReport({ version: "2.1.0", local: "", remote: "" }).problems,
    ).toEqual([]);
    expect(
      tagReport({ version: "2.1.0", local: "", remote: null }).lines.join(),
    ).toMatch(/could not be read/);
  });
});

describe("tarballReport", () => {
  const manifest = { name: "@mapcairn/geolint", version: "2.1.0" };
  it("reports the file count and size", () => {
    const report = tarballReport({
      manifest,
      files: ["package.json", "dist/a.js"],
      size: 2048,
      version: "2.1.0",
    });
    expect(report.problems).toEqual([]);
    expect(report.lines[0]).toMatch(/2 files.*2\.0 KiB/);
  });
  it("fails when dist is missing, because the build has not run", () => {
    const report = tarballReport({
      manifest,
      files: ["package.json"],
      size: 1,
      version: "2.1.0",
    });
    expect(report.problems[0]).toMatch(/pnpm run build/);
  });
  it("fails on a file the package does not ship", () => {
    const report = tarballReport({
      manifest,
      files: ["secrets.txt", "dist/a.js"],
      size: 1,
      version: "2.1.0",
    });
    expect(report.problems[0]).toMatch(/unexpected file/);
  });
});

describe("registryReport", () => {
  it("fails when the version is already published", () => {
    expect(
      registryReport({
        version: "2.0.0",
        versions: ["1.0.0", "2.0.0"],
        latest: "2.0.0",
      }).problems,
    ).toHaveLength(1);
  });
  it("passes for a new version and names the latest", () => {
    const report = registryReport({
      version: "2.1.0",
      versions: ["2.0.0"],
      latest: "2.0.0",
    });
    expect(report.problems).toEqual([]);
    expect(report.lines.join()).toMatch(/latest is 2\.0\.0/);
  });
  it("says when the registry could not be read", () => {
    expect(
      registryReport({
        version: "2.1.0",
        versions: null,
        latest: null,
      }).lines.join(),
    ).toMatch(/could not be read/);
  });
});

describe("environmentReport", () => {
  it("warns when a branch-only rule would stop a tag", () => {
    const report = environmentReport({
      environment: {
        protection_rules: [{ type: "required_reviewers" }],
        deployment_branch_policy: { custom_branch_policies: true },
      },
      policies: [
        { name: "main", type: "branch" },
        { name: "v-fix", type: "branch" },
      ],
    });
    expect(report.lines.join("\n")).toMatch(/required reviewer/);
    expect(report.lines.join("\n")).toMatch(/does not allow a v\* tag/);
  });
  it("says when it could not be read", () => {
    expect(environmentReport(null).lines.join()).toMatch(/could not be read/);
  });
});

const FILES: Record<string, string> = {
  "package.json": '{"name":"@mapcairn/geolint","version":"2.1.0"}',
  "CHANGELOG.md": "## 2.1.0\n\nNotes.",
  "src/engine/version.ts": 'export const VERSION = "2.1.0";',
};

describe("checkRelease", () => {
  const tools = (over: Record<string, string> = {}) => ({
    read: (file: string) => over[file] ?? FILES[file] ?? "",
    git: () => ({ status: 0, stdout: "", stderr: "" }),
    npm: (args: string[]) =>
      args[0] === "pack"
        ? {
            status: 0,
            stdout: JSON.stringify([
              {
                size: 100,
                files: [{ path: "package.json" }, { path: "dist/a.js" }],
              },
            ]),
            stderr: "",
          }
        : {
            status: 0,
            stdout: JSON.stringify(
              args.includes("dist-tags") ? { latest: "2.0.0" } : ["2.0.0"],
            ),
            stderr: "",
          },
    gh: () => ({ status: 1, stdout: "", stderr: "" }),
  });

  it("is ready and ends with the Left for you line", () => {
    const { lines, problems } = checkRelease(tools());
    expect(problems).toEqual([]);
    expect(lines.at(-1)).toBe(LEFT_FOR_YOU);
  });

  it("fails when the versions disagree", () => {
    const { problems } = checkRelease(
      tools({ "src/engine/version.ts": 'export const VERSION = "2.0.0";' }),
    );
    expect(problems.join()).toMatch(/version\.ts/);
  });

  it("only ever calls read-only commands", () => {
    const seen: string[][] = [];
    const t = tools();
    checkRelease({
      ...t,
      git: (a: string[]) => {
        seen.push(["git", ...a]);
        return t.git();
      },
      npm: (a: string[]) => {
        seen.push(["npm", ...a]);
        return t.npm(a);
      },
      gh: (a: string[]) => {
        seen.push(["gh", ...a]);
        return t.gh();
      },
    });
    const allowed = [
      "git tag",
      "git ls-remote",
      "npm pack",
      "npm view",
      "gh api",
    ];
    for (const call of seen) {
      expect(allowed).toContain(`${call[0]} ${call[1]}`);
    }
    expect(seen.find((c) => c[0] === "npm" && c[1] === "pack")).toContain(
      "--dry-run",
    );
  });
});
