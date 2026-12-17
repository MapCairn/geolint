// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import { lintText } from "./lint.js";
import { geoJsonSequenceReader, ndjsonReader } from "./reader/delimited.js";

const RS = "\u001e";

/** A closed ring wound clockwise, which `winding-order` reports, with a trailing blank line to test. */
const CLOCKWISE = [
  [10, 10],
  [10, 11],
  [11, 11],
  [11, 10],
  [10, 10],
];

const features = [
  {
    type: "Feature",
    properties: null,
    geometry: { type: "Point", coordinates: [1, 2] },
  },
  {
    type: "Feature",
    properties: null,
    geometry: { type: "Polygon", coordinates: [CLOCKWISE] },
  },
  {
    type: "Feature",
    properties: null,
    geometry: { type: "Point", coordinates: [500, 2] },
  },
];

const collection = JSON.stringify({ type: "FeatureCollection", features });
const lines = `${features.map((feature) => JSON.stringify(feature)).join("\n")}\n`;

/** A finding without the place the reader added, so it compares with the collection's. */
function bare(report: Awaited<ReturnType<typeof lintText>>) {
  return report.findings.map(
    ({ line: _line, column: _column, ...rest }) => rest,
  );
}

describe("linting newline-delimited input", () => {
  it("gives the findings of the equivalent collection, each with the line its feature is on", async () => {
    const expected = await lintText(collection);
    const actual = await lintText(lines, { reader: ndjsonReader });
    expect(expected.findings.length).toBeGreaterThan(0);
    expect(bare(actual)).toEqual(bare(expected));
    expect(actual.featureCount).toBe(3);
    expect(actual.inputError).toBeUndefined();
    const placed = actual.findings.map((f) => [f.path.split("/")[2], f.line]);
    expect(placed).toEqual(
      expect.arrayContaining([
        ["1", 2],
        ["2", 3],
      ]),
    );
    expect(actual.findings.every((f) => f.column === 1)).toBe(true);
  });

  it("gives the same findings for a text sequence", async () => {
    const sequence = features
      .map((feature) => `${RS}${JSON.stringify(feature, null, 1)}\n`)
      .join("");
    const expected = await lintText(collection);
    const actual = await lintText(sequence, { reader: geoJsonSequenceReader });
    expect(bare(actual)).toEqual(bare(expected));
  });

  it("reads an empty input as a collection with no features", async () => {
    const expected = await lintText(
      '{"type":"FeatureCollection","features":[]}',
    );
    const actual = await lintText("", { reader: ndjsonReader });
    expect(actual.findings).toEqual(expected.findings);
    expect(actual.featureCount).toBe(0);
  });

  it("reports a line that is not a feature through the structure rule, at its line", async () => {
    const report = await lintText('{"type":"Point","coordinates":[1,2]}\n', {
      reader: ndjsonReader,
    });
    expect(report.findings.map((f) => [f.ruleId, f.path, f.line])).toEqual([
      ["structure", "/features/0/type", 1],
    ]);
  });

  it("stops at a bad line with an input error and no flood of findings", async () => {
    const report = await lintText(`${lines}{"type":\n`, {
      reader: ndjsonReader,
    });
    expect(report.inputError?.message).toMatch(/^Invalid JSON in line 4\./);
    expect(report.featureCount).toBe(3);
  });

  it("explains a collection read as newline-delimited with one input error", async () => {
    const report = await lintText(
      JSON.stringify({ type: "FeatureCollection", features }, null, 2),
      {
        reader: ndjsonReader,
      },
    );
    expect(report.findings).toEqual([]);
    expect(report.inputError?.message).toMatch(
      /line 1.*one complete value on each line/s,
    );
  });

  it("lints a very deeply nested line without throwing", async () => {
    const depth = 100_000;
    const deep = `{"type":"Feature","properties":null,"geometry":{"type":"Polygon","coordinates":${"[".repeat(depth)}${"]".repeat(depth)}}}`;
    const report = await lintText(`${deep}\n`, { reader: ndjsonReader });
    expect(report.featureCount).toBe(1);
    expect(report.findings.length).toBeGreaterThan(0);
  });
});
