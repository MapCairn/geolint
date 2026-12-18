// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  distTagReport,
  integrityReport,
  isOutsideRepository,
  parsePublishedArguments,
  provenanceReport,
  verifyPublished,
  // @ts-expect-error The scripts are dependency-free JavaScript with JSDoc types.
} from "../release/verifyPublished.mjs";

const BYTES = Buffer.from("tarball");
const INTEGRITY = `sha512-${createHash("sha512").update(BYTES).digest("base64")}`;
const SHASUM = createHash("sha1").update(BYTES).digest("hex");
const DIST = {
  integrity: INTEGRITY,
  shasum: SHASUM,
  attestations: {
    provenance: { predicateType: "https://slsa.dev/provenance/v1" },
  },
};

describe("parsePublishedArguments", () => {
  it("takes a version and an optional folder", () => {
    expect(parsePublishedArguments(["2.0.0"])).toEqual({ version: "2.0.0" });
    expect(parsePublishedArguments(["2.0.0-rc.1", "out"])).toEqual({
      version: "2.0.0-rc.1",
      folder: "out",
    });
  });

  it.each([
    [[]],
    [["v2.0.0"]],
    [["2.0"]],
    [["2.0.0", "a", "b"]],
    [["2.0.0", "-x"]],
  ])("refuses %j", (argv) => {
    expect(() => parsePublishedArguments(argv)).toThrow(/Usage/);
  });
});

describe("isOutsideRepository", () => {
  it("accepts a sibling folder and refuses the repository or one inside it", () => {
    expect(isOutsideRepository("/a/tmp/x", "/a/repo")).toBe(true);
    expect(isOutsideRepository("/a/repo", "/a/repo")).toBe(false);
    expect(isOutsideRepository("/a/repo/x/y", "/a/repo")).toBe(false);
  });
});

describe("provenanceReport", () => {
  it("passes when the registry holds a provenance attestation", () => {
    expect(provenanceReport(DIST).problems).toEqual([]);
  });

  it("fails without one", () => {
    expect(provenanceReport({ integrity: INTEGRITY }).problems).toHaveLength(1);
  });
});

describe("distTagReport", () => {
  it("expects a stable version under latest", () => {
    expect(distTagReport({ latest: "2.0.0" }, "2.0.0").problems).toEqual([]);
    expect(distTagReport({ latest: "1.9.0" }, "2.0.0").problems).toHaveLength(
      1,
    );
  });

  it("expects a prerelease under next and never under latest", () => {
    expect(
      distTagReport({ next: "2.0.0-rc.1", latest: "1.9.0" }, "2.0.0-rc.1")
        .problems,
    ).toEqual([]);
    expect(
      distTagReport({ latest: "2.0.0-rc.1" }, "2.0.0-rc.1").problems,
    ).toHaveLength(2);
  });
});

describe("integrityReport", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "geolint-published-test-"));
  writeFileSync(path.join(folder, "mapcairn-geolint-2.0.0.tgz"), BYTES);

  it("says plainly when no folder was given", () => {
    const report = integrityReport({ folder: undefined, dist: DIST });
    expect(report.problems).toEqual([]);
    expect(report.lines[0]).toMatch(/not compared/);
  });

  it("passes when the registry digests match the tarball", () => {
    expect(integrityReport({ folder, dist: DIST }).problems).toEqual([]);
  });

  it("fails when the registry holds other bytes", () => {
    const other = { ...DIST, shasum: "0".repeat(40) };
    expect(integrityReport({ folder, dist: other }).problems[0]).toMatch(
      /differs/,
    );
  });

  it("fails when the registry gave no digest", () => {
    expect(integrityReport({ folder, dist: {} }).problems[0]).toMatch(
      /no integrity/,
    );
  });
});

describe("verifyPublished", () => {
  const ok = { status: 0, stderr: "" };
  const view = (value: unknown) => ({ ...ok, stdout: JSON.stringify(value) });

  /** A fake that records every npm and node call and answers like a healthy release. */
  function fakes(
    overrides: Record<
      string,
      { status: number | null; stdout: string; stderr: string }
    > = {},
  ) {
    const calls: string[][] = [];
    const npm = (args: string[]) => {
      calls.push(args);
      const key = args.join(" ");
      const found = Object.entries(overrides).find(([part]) =>
        key.includes(part),
      );
      if (found) {
        return found[1];
      }
      if (args[0] === "view" && args.includes("dist")) {
        return view(DIST);
      }
      if (args[0] === "view") {
        return view({ latest: "2.0.0" });
      }
      return { ...ok, stdout: "" };
    };
    const node = (args: string[]) => {
      if (args.includes("--version")) {
        return { ...ok, stdout: "2.0.0\n" };
      }
      return {
        status: args.some((arg) => arg.endsWith("dirty.geojson")) ? 2 : 0,
        stdout: "",
        stderr: "",
      };
    };
    return { calls, npm, node };
  }

  it("passes for a healthy release and only reads the registry", () => {
    const { calls, npm, node } = fakes();
    const result = verifyPublished(
      { version: "2.0.0" },
      { npm, node, workFolder: "/w", repository: "/r" },
    );
    expect(result.problems).toEqual([]);
    const verbs = calls.map((call) => call[0]);
    expect(
      verbs.every((verb) => ["view", "install", "audit"].includes(verb ?? "")),
    ).toBe(true);
  });

  it("reports a version the registry does not have", () => {
    const { npm, node } = fakes({
      "dist --json": { status: 1, stdout: "", stderr: "npm error code E404" },
    });
    const result = verifyPublished(
      { version: "9.9.9" },
      { npm, node, workFolder: "/w", repository: "/r" },
    );
    expect(result.problems.join("\n")).toMatch(/not on the registry/);
  });

  it("reports a failed signature audit and a failing installed command", () => {
    const { npm } = fakes({
      "audit signatures": { status: 1, stdout: "", stderr: "bad" },
    });
    const node = () => ({ status: 1, stdout: "", stderr: "" });
    const result = verifyPublished(
      { version: "2.0.0" },
      { npm, node, workFolder: "/w", repository: "/r" },
    );
    expect(result.problems.join("\n")).toMatch(/signatures/);
    expect(result.problems.join("\n")).toMatch(/installed geolint/);
  });
});
