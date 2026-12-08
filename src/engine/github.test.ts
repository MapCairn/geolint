// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import { formatGithub } from "./github.js";
import type { FileReport } from "./report.js";
import type { Finding } from "./types.js";

const finding = (overrides: Partial<Finding> = {}): Finding => ({
  ruleId: "winding-order",
  severity: "warning",
  confidence: "high",
  path: "/features/0/geometry/coordinates/0",
  message: "The outer ring runs clockwise.",
  fixable: true,
  ...overrides,
});

const report = (
  file: string,
  findings: Finding[],
  inputError?: { message: string; offset: number },
): FileReport => ({
  file,
  report: { findings, featureCount: 1, inputError },
});

describe("formatGithub", () => {
  it("writes one workflow command for each finding, then the summary", () => {
    const text = formatGithub([
      report("a.geojson", [
        finding(),
        finding({ ruleId: "structure", severity: "error", path: "" }),
        finding({ ruleId: "precision", severity: "info" }),
      ]),
    ]);
    expect(text.split("\n")).toEqual([
      "::warning file=a.geojson,title=winding-order::The outer ring runs clockwise. (/features/0/geometry/coordinates/0, high confidence)",
      "::error file=a.geojson,title=structure::The outer ring runs clockwise. ((document), high confidence)",
      "::notice file=a.geojson,title=precision::The outer ring runs clockwise. (/features/0/geometry/coordinates/0, high confidence)",
      "1 error, 1 warning, 1 info in 1 file.",
      "",
    ]);
  });

  it("reports an input that could not be read as an error", () => {
    const text = formatGithub([
      report("b.geojson", [], { message: "Unexpected end.", offset: 12 }),
    ]);
    expect(text).toContain(
      "::error file=b.geojson,title=invalid-input::could not be read past byte 12: Unexpected end.\n",
    );
  });

  it("escapes what a workflow command treats as markup", () => {
    const text = formatGithub([
      report("dir,1:x%.geojson", [
        finding({ message: "100%\r\nnext\u001b[31m line ::error::injected" }),
      ]),
    ]);
    const [first] = text.split("\n");
    expect(first).toContain("file=dir%2C1%3Ax%25.geojson,");
    expect(first).toContain(
      "100%25\\x0d\\nnext\\x1b[31m line ::error::injected",
    );
    expect(text.split("\n")).toHaveLength(3);
  });

  it("puts the line and column of a located finding in the annotation", () => {
    const text = formatGithub([
      report("a.geojson", [finding({ line: 12, column: 7 }), finding()]),
    ]);
    const [located, unlocated] = text.split("\n");
    expect(located).toContain(
      "::warning file=a.geojson,line=12,col=7,title=winding-order::",
    );
    expect(unlocated).toContain(
      "::warning file=a.geojson,title=winding-order::",
    );
  });
});
