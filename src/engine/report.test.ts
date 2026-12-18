// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import type { LintReport } from "./lint.js";
import {
  EXIT,
  exitCodeFor,
  type FileReport,
  formatJson,
  formatText,
  summarise,
  textReportPieces,
} from "./report.js";
import type { Finding, Severity } from "./types.js";

function finding(severity: Severity, path = "/features/0"): Finding {
  return {
    ruleId: "winding-order",
    severity,
    confidence: "high",
    path,
    message: "Something is wrong.",
    fixable: false,
  };
}

function file(
  name: string,
  findings: Finding[],
  inputError?: LintReport["inputError"],
): FileReport {
  return { file: name, report: { findings, featureCount: 1, inputError } };
}

describe("exitCodeFor", () => {
  it("is 0 for no findings and for information only", () => {
    expect(exitCodeFor([file("a", [])])).toBe(EXIT.clean);
    expect(exitCodeFor([file("a", [finding("info")])])).toBe(EXIT.clean);
    expect(exitCodeFor([])).toBe(EXIT.clean);
  });

  it("is 1 for warnings only and 2 when any file has an error", () => {
    expect(exitCodeFor([file("a", [finding("warning")])])).toBe(EXIT.warnings);
    expect(
      exitCodeFor([
        file("a", [finding("warning")]),
        file("b", [finding("error")]),
      ]),
    ).toBe(EXIT.errors);
  });

  it("is 3 when any input could not be read, whatever else was found", () => {
    const unreadable = file("b", [], { message: "Unexpected end", offset: 10 });
    expect(exitCodeFor([file("a", [finding("error")]), unreadable])).toBe(
      EXIT.unreadable,
    );
  });
});

describe("exitCodeFor with failOn", () => {
  it("ignores warnings when asked to fail on errors only", () => {
    const warned = [file("a", [finding("warning")])];
    expect(exitCodeFor(warned, "error")).toBe(EXIT.clean);
    expect(exitCodeFor(warned, "warning")).toBe(EXIT.warnings);
    expect(exitCodeFor([file("a", [finding("error")])], "error")).toBe(
      EXIT.errors,
    );
  });

  it("still gives 3 for an unreadable input", () => {
    const unreadable = file("b", [], { message: "Unexpected end", offset: 10 });
    expect(exitCodeFor([unreadable], "error")).toBe(EXIT.unreadable);
  });
});

describe("textReportPieces with colour", () => {
  const ESC = String.fromCharCode(27);
  const reports = [
    file("a", [finding("error"), finding("warning"), finding("info")]),
    file("b", [], { message: "Unexpected end", offset: 10 }),
  ];
  const text = (color: boolean) =>
    [...textReportPieces(reports, { color })].join("");

  it("colours each severity word and nothing else", () => {
    const coloured = text(true);
    expect(coloured).toContain(`${ESC}[31merror${ESC}[0m winding-order`);
    expect(coloured).toContain(`${ESC}[33mwarning${ESC}[0m winding-order`);
    expect(coloured).toContain(`${ESC}[36minfo${ESC}[0m winding-order`);
    expect(coloured).toContain(`${ESC}[31merror${ESC}[0m invalid-input`);
  });

  it("is the plain text once the colour codes are removed", () => {
    const stripped = text(true).replaceAll(
      new RegExp(`${ESC}\\[\\d+m`, "g"),
      "",
    );
    expect(stripped).toBe(text(false));
    expect(text(false)).toBe(formatText(reports));
    expect(text(false)).not.toContain(ESC);
  });
});

describe("a finding with a line and column", () => {
  const located = { ...finding("error", "/features/0"), line: 4, column: 17 };

  it("starts the text line with file:line:column when the place is known", () => {
    expect(formatText([file("a.geojson", [located, finding("warning")])])).toBe(
      [
        "a.geojson:4:17: error winding-order (high confidence) /features/0 Something is wrong.",
        "a.geojson: warning winding-order (high confidence) /features/0 Something is wrong.",
        "1 error, 1 warning, 0 info in 1 file.",
        "",
      ].join("\n"),
    );
  });

  it("has line and column in the JSON, and only on findings that have them", () => {
    const parsed = JSON.parse(
      formatJson([file("a.geojson", [located, finding("warning")])]),
    );
    expect(parsed.files[0].findings[0]).toMatchObject({ line: 4, column: 17 });
    expect(parsed.files[0].findings[1]).not.toHaveProperty("line");
    expect(parsed.files[0].findings[1]).not.toHaveProperty("column");
  });
});

describe("summarise", () => {
  it("counts each severity and the unreadable inputs", () => {
    expect(
      summarise([
        file("a", [
          finding("error"),
          finding("warning"),
          finding("info"),
          finding("info"),
        ]),
        file("b", [], { message: "x", offset: 0 }),
      ]),
    ).toEqual({ files: 2, errors: 1, warnings: 1, infos: 2, unreadable: 1 });
  });
});

describe("formatText", () => {
  it("prints one greppable line for each finding and a summary", () => {
    const text = formatText([
      file("data.geojson", [finding("error", "/features/3")]),
    ]);
    expect(text).toBe(
      [
        "data.geojson: error winding-order (high confidence) /features/3 Something is wrong.",
        "1 error, 0 warnings, 0 info in 1 file.",
        "",
      ].join("\n"),
    );
  });

  it("names the document for an empty pointer and reports an unreadable input", () => {
    const text = formatText([
      file("a.geojson", [finding("warning", "")]),
      file("b.geojson", [], { message: "Unexpected end of input", offset: 42 }),
    ]);
    expect(text).toContain(
      "a.geojson: warning winding-order (high confidence) (document) Something",
    );
    expect(text).toContain(
      "b.geojson: error invalid-input could not be read past byte 42: Unexpected end of input",
    );
    expect(text).toContain("1 warning, ");
    expect(text).toContain("in 2 files.");
  });

  it("says how many inputs were unreadable next to the counts", () => {
    const text = formatText([
      file("b.geojson", [], { message: "Unexpected end of input", offset: 42 }),
    ]);
    expect(text).toContain(
      "0 errors, 0 warnings, 0 info, 1 unreadable in 1 file.",
    );
  });

  it("leaves the unreadable count out when every input was read", () => {
    expect(formatText([file("a", [])])).not.toContain("unreadable");
  });

  it("words an input that could not be read at all without a byte offset", () => {
    const text = formatText([
      file("b.geojson", [], { message: "Unexpected token", offset: 0 }),
    ]);
    expect(text).toContain(
      "b.geojson: error invalid-input could not be read: Unexpected token",
    );
  });

  it("escapes control characters in a message and a file name, so output cannot move the cursor or split a line", () => {
    const text = formatText([
      file("a\u001b[2Jb.geojson", [
        { ...finding("warning", "/x"), message: "crs is \u001b[31mred\nnext" },
      ]),
    ]);
    const codes = [...text].map((character) => character.charCodeAt(0));
    expect(codes.filter((code) => code < 0x20 && code !== 0x0a)).toEqual([]);
    expect(codes).not.toContain(0x7f);
    expect(text.split("\n")).toHaveLength(3);
    expect(text).toContain("a\\x1b[2Jb.geojson");
    expect(text).toContain("crs is \\x1b[31mred\\nnext");
  });
});

describe("formatText escaping", () => {
  function messageLine(message: string): string {
    const text = formatText([
      file("f", [{ ...finding("warning", "/x"), message }]),
    ]);
    const line = text.split("\n")[0] as string;
    return line.slice(line.indexOf("/x ") + "/x ".length);
  }

  it.each([
    ["a plain message", "plain text", "plain text"],
    [
      "a message with no characters to escape",
      "naïve café 東京 😀",
      "naïve café 東京 😀",
    ],
    ["the first code that is not a control", "\u0020~\u00a0", "\u0020~\u00a0"],
    ["a tab", "a\tb", "a\\tb"],
    ["a newline", "a\nb", "a\\nb"],
    ["the lowest control", "\u0000", "\\x00"],
    ["the highest C0 control", "\u001f", "\\x1f"],
    ["delete", "\u007f", "\\x7f"],
    ["the highest C1 control", "\u009f", "\\x9f"],
    [
      "a control at the start and at the end",
      "\u001bred\u001b",
      "\\x1bred\\x1b",
    ],
    ["controls next to each other", "a\r\n\u001bb", "a\\x0d\\n\\x1bb"],
    ["the first bidirectional embedding control", "a\u202ab", "a\\u202ab"],
    ["right-to-left override", "a\u202eb", "a\\u202eb"],
    ["the last bidirectional embedding control", "\u202e", "\\u202e"],
    ["the first bidirectional isolate", "\u2066", "\\u2066"],
    ["the last bidirectional isolate", "\u2069", "\\u2069"],
    ["a line separator", "a\u2028b", "a\\u2028b"],
    ["a paragraph separator", "a\u2029b", "a\\u2029b"],
    [
      "the characters beside the escaped ranges",
      "\u2027\u202f\u2065\u206a",
      "\u2027\u202f\u2065\u206a",
    ],
    ["a control between two emoji", "😀\u0007😀", "😀\\x07😀"],
  ])("writes %s as expected", (_name, message, expected) => {
    expect(messageLine(message)).toBe(expected);
  });

  it("writes one line for each of many findings, with and without controls", () => {
    const findings = Array.from({ length: 20_000 }, (_, index) => ({
      ...finding("warning", `/features/${index}`),
      message: index % 2 === 0 ? "wound clockwise" : "name is \u001b[31mred",
    }));

    const lines = formatText([file("f", findings)]).split("\n");

    expect(lines).toHaveLength(findings.length + 2);
    expect(lines[0]).toContain("wound clockwise");
    expect(lines[1]).toContain("name is \\x1b[31mred");
    expect(lines.at(-3)).toContain("name is \\x1b[31mred");
  });
});

describe("formatJson", () => {
  it("is versioned, has a summary, and carries every finding", () => {
    const parsed = JSON.parse(
      formatJson([
        file("a", [finding("error")]),
        file("b", [], { message: "m", offset: 3 }),
      ]),
    );
    expect(parsed.version).toBe(1);
    expect(parsed.files[0]).toMatchObject({
      file: "a",
      featureCount: 1,
      inputError: null,
    });
    expect(parsed.files[0].findings[0]).toMatchObject({
      ruleId: "winding-order",
      path: "/features/0",
    });
    expect(parsed.files[1].inputError).toEqual({ message: "m", offset: 3 });
    expect(parsed.summary).toMatchObject({
      files: 2,
      errors: 1,
      unreadable: 1,
    });
  });
});
