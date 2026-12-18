// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import { FixError } from "./fix.js";
import { fixBytes } from "./fixBytes.js";
import { LintUsageError } from "./lint.js";
import { geoJsonSequenceReader, ndjsonReader } from "./reader/delimited.js";
import { precisionRule } from "./rules/precision.js";
import type { Reader } from "./types.js";

/** A point with more decimals than `precision` keeps. */
const longPoint = {
  type: "Feature",
  properties: null,
  geometry: { type: "Point", coordinates: [1.123456789, 2] },
};
const roundedPoint = {
  ...longPoint,
  geometry: { type: "Point", coordinates: [1.1234568, 2] },
};
const tidyPoint = {
  type: "Feature",
  properties: null,
  geometry: { type: "Point", coordinates: [3, 4] },
};

async function* bytesOf(text: string): AsyncGenerator<Uint8Array> {
  yield new TextEncoder().encode(text);
}

async function readAll(text: AsyncIterable<string>): Promise<string> {
  let output = "";
  for await (const piece of text) {
    output += piece;
  }
  return output;
}

describe("fixBytes", () => {
  it("fixes a GeoJSON document with every rule when given no options, and counts what it changed", async () => {
    const run = fixBytes(
      bytesOf(
        JSON.stringify({
          type: "FeatureCollection",
          features: [longPoint, tidyPoint],
        }),
      ),
    );
    const output = await readAll(run.text);
    expect(JSON.parse(output).features).toEqual([roundedPoint, tidyPoint]);
    expect(run.stats).toEqual({ features: 2, changed: 1 });
  });

  it("counts as the text is read, so the stats are final once it has been read to its end", async () => {
    const run = fixBytes(bytesOf(JSON.stringify(longPoint)));
    expect(run.stats).toEqual({ features: 0, changed: 0 });
    await readAll(run.text);
    expect(run.stats).toEqual({ features: 1, changed: 1 });
  });

  it("reads newline-delimited GeoJSON with the ndjson reader, keeping the line ends", async () => {
    const run = fixBytes(
      bytesOf(`${JSON.stringify(longPoint)}\n${JSON.stringify(tidyPoint)}\n`),
      { reader: ndjsonReader },
    );
    expect(await readAll(run.text)).toBe(
      `${JSON.stringify(roundedPoint)}\n${JSON.stringify(tidyPoint)}\n`,
    );
    expect(run.stats).toEqual({ features: 2, changed: 1 });
  });

  it("reads a GeoJSON text sequence with the sequence reader", async () => {
    const run = fixBytes(bytesOf(`\u001e${JSON.stringify(longPoint)}\n`), {
      reader: geoJsonSequenceReader,
    });
    expect(await readAll(run.text)).toBe(
      `\u001e${JSON.stringify(roundedPoint)}\n`,
    );
  });

  it("leaves out the fixes of the ignored rules", async () => {
    const text = JSON.stringify(longPoint);
    const run = fixBytes(bytesOf(text), { ignore: ["precision"] });
    expect(await readAll(run.text)).toBe(text);
    expect(run.stats).toEqual({ features: 1, changed: 0 });
  });

  it("applies only the fixes of the rules it is given", async () => {
    const unclosed = {
      type: "Feature",
      properties: null,
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [0.123456789, 0],
            [0, 1],
            [1, 1],
          ],
        ],
      },
    };
    const run = fixBytes(bytesOf(JSON.stringify(unclosed)), {
      rules: [precisionRule],
    });
    expect(JSON.parse(await readAll(run.text)).geometry.coordinates).toEqual([
      [
        [0.1234568, 0],
        [0, 1],
        [1, 1],
      ],
    ]);
  });

  it("refuses a rule id that does not exist before reading anything", () => {
    expect(() => fixBytes(bytesOf("{}"), { ignore: ["no-such-rule"] })).toThrow(
      LintUsageError,
    );
  });

  it("refuses a reader for a format it has no fix for", () => {
    const csv: Reader = { format: "csv", read: ndjsonReader.read };
    expect(() => fixBytes(bytesOf(""), { reader: csv })).toThrow(
      new LintUsageError("No fix for the input format csv."),
    );
  });

  it("throws a FixError while the text is read when the input is not valid JSON", async () => {
    const run = fixBytes(bytesOf('{"type":'));
    await expect(readAll(run.text)).rejects.toThrow(FixError);
  });
});
