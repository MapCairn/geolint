// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import { FixError, type FixStats, fixFeature } from "./fix.js";
import { fixNdjson, fixSequence } from "./fixDelimited.js";
import { lintText } from "./lint.js";
import { geoJsonSequenceReader, ndjsonReader } from "./reader/delimited.js";
import { rules } from "./rules/index.js";
import type { RuleContext } from "./types.js";

const context: RuleContext = { regions: [], countries: undefined };
const RS = "\u001e";

/** Clockwise, unclosed, with a repeated vertex and long decimals: every fix has work to do. */
const messy = {
  type: "Feature",
  properties: { name: "messy" },
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [0.123456789, 0],
        [0, 1],
        [1, 1],
        [1, 1],
        [1, 0],
      ],
    ],
  },
};

/** Valid, but written with spacing that `JSON.stringify` would not give back. */
const SPACED =
  '{ "type": "Feature", "properties": null,  "geometry": {"type":"Point","coordinates":[10.0, 20]} }';

async function* chunked(
  text: string,
  size?: number,
): AsyncGenerator<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  const step = Math.max(size ?? bytes.length, 1);
  yield bytes.slice(0, step);
  for (let i = step; i < bytes.length; i += step) {
    yield bytes.slice(i, i + step);
  }
}

type Fixer = typeof fixNdjson;

async function run(
  fixer: Fixer,
  text: string,
  size?: number,
): Promise<{ output: string; stats: FixStats }> {
  const stats: FixStats = { features: 0, changed: 0 };
  let output = "";
  for await (const piece of fixer(chunked(text, size), context, rules, stats)) {
    output += piece;
  }
  return { output, stats };
}

const fixedMessy = JSON.stringify(fixFeature(messy, context, rules));

describe("fixNdjson", () => {
  it.each([
    ["an empty input", ""],
    ["a file with no trailing newline", SPACED],
    ["blank lines and CRLF line ends", `${SPACED}\r\n\r\n${SPACED}\r\n`],
    ["a byte order mark and indentation", `﻿  ${SPACED}\n   \n`],
  ])(
    "copies %s byte for byte when no line needs a repair",
    async (_name, text) => {
      const { output, stats } = await run(fixNdjson, text);
      expect(output).toBe(text);
      expect(stats.changed).toBe(0);
    },
  );

  it("rewrites only the line that needed a repair", async () => {
    const text = `${SPACED}\n\n  ${JSON.stringify(messy)}\r\n${SPACED}\n`;
    const { output, stats } = await run(fixNdjson, text);
    expect(output).toBe(`${SPACED}\n\n  ${fixedMessy}\r\n${SPACED}\n`);
    expect(stats).toEqual({ features: 3, changed: 1 });
  });

  it.each([
    ["a number", "5"],
    ["a string", '"text"'],
    ["null", "null"],
    ["an array", "[1, 2]"],
  ])("leaves a line that holds %s as it is", async (_name, record) => {
    const text = `${record}\n${JSON.stringify(messy)}\n`;
    const { output, stats } = await run(fixNdjson, text);
    expect(output).toBe(`${record}\n${fixedMessy}\n`);
    expect(stats).toEqual({ features: 2, changed: 1 });
  });

  it("keeps the text of a repaired line's members other than its geometry", async () => {
    const properties = '{"big":9007199254740993,"huge":1e999,"a":1,"a":2}';
    const { output } = await run(
      fixNdjson,
      `{"type":"Feature","properties":${properties},"geometry":{"type":"Point","coordinates":[1.123456789,2]}}\n`,
    );
    expect(output).toBe(
      `{"type":"Feature","properties":${properties},"geometry":{"type":"Point","coordinates":[1.1234568,2]}}\n`,
    );
  });

  it("gives the same text however the input is cut into chunks", async () => {
    const text = `${SPACED}\n${JSON.stringify(messy)}\n${SPACED}`;
    const whole = await run(fixNdjson, text);
    for (const size of [1, 7, 64]) {
      expect(await run(fixNdjson, text, size)).toEqual(whole);
    }
  });

  it("fixes a bare geometry on a line as the document fixer does, and leaves a value that is neither", async () => {
    const geometry = JSON.stringify(messy.geometry);
    const other = '{"type":"Sensor","reading":1.123456789123}';
    const { output } = await run(fixNdjson, `${geometry}\n${other}\n`);
    const [fixed, untouched] = output.split("\n");
    expect(JSON.parse(fixed ?? "")).toEqual(
      (fixFeature(messy, context, rules) as typeof messy).geometry,
    );
    expect(untouched).toBe(other);
  });

  it("is idempotent, and leaves nothing for the repairing rules to find", async () => {
    const text = `${JSON.stringify(messy)}\n${SPACED}\n`;
    const once = await run(fixNdjson, text);
    const twice = await run(fixNdjson, once.output);
    expect(twice.output).toBe(once.output);
    expect(twice.stats.changed).toBe(0);
    const report = await lintText(once.output, { reader: ndjsonReader });
    expect(report.inputError).toBeUndefined();
    expect(report.findings.filter((f) => f.fixable)).toEqual([]);
  });

  it("throws a FixError that names the line when a line is not JSON", async () => {
    await expect(run(fixNdjson, `${SPACED}\n{"type":\n`)).rejects.toThrow(
      FixError,
    );
    await expect(run(fixNdjson, `${SPACED}\n{"type":\n`)).rejects.toThrow(
      /line 2/,
    );
  });

  it("throws a FixError for text that is not UTF-8", async () => {
    const stats: FixStats = { features: 0, changed: 0 };
    async function* bad(): AsyncGenerator<Uint8Array> {
      yield new Uint8Array([0x7b, 0xff, 0x7d, 0x0a]);
    }
    await expect(
      (async () => {
        for await (const _ of fixNdjson(bad(), context, rules, stats)) {
          // drain
        }
      })(),
    ).rejects.toThrow(/UTF-8/);
  });
});

describe("fixSequence", () => {
  it("copies a sequence byte for byte when no record needs a repair", async () => {
    const text = `${RS}${JSON.stringify(JSON.parse(SPACED), null, 1)}\n${RS}${SPACED}\n`;
    const { output, stats } = await run(fixSequence, text);
    expect(output).toBe(text);
    expect(stats.changed).toBe(0);
  });

  it("rewrites a record that runs over several lines as one line, keeping the separators and the white space around it", async () => {
    const pretty = JSON.stringify(messy, null, 2);
    const text = `${RS}${SPACED}\n${RS}${pretty}\n\n${RS}${SPACED}\n`;
    const { output, stats } = await run(fixSequence, text);
    // Members other than the geometry keep their text, less the line breaks.
    const fixedPretty = fixedMessy.replace(
      '{"name":"messy"}',
      '{    "name": "messy"  }',
    );
    expect(output).toBe(
      `${RS}${SPACED}\n${RS}${fixedPretty}\n\n${RS}${SPACED}\n`,
    );
    expect(stats).toEqual({ features: 3, changed: 1 });
  });

  it("gives the same text however the input is cut into chunks", async () => {
    const text = `${RS}${JSON.stringify(messy, null, 1)}\n${RS}${SPACED}\n`;
    const whole = await run(fixSequence, text);
    for (const size of [1, 5, 64]) {
      expect(await run(fixSequence, text, size)).toEqual(whole);
    }
  });

  it("reads what it wrote as the same sequence, with nothing left to repair", async () => {
    const text = `${RS}${JSON.stringify(messy, null, 1)}\n`;
    const { output } = await run(fixSequence, text);
    const report = await lintText(output, { reader: geoJsonSequenceReader });
    expect(report.inputError).toBeUndefined();
    expect(report.featureCount).toBe(1);
    expect(report.findings.filter((f) => f.fixable)).toEqual([]);
  });

  it("throws a FixError for text before the first separator, and for a record that is not JSON", async () => {
    await expect(
      run(fixSequence, `${SPACED}\n${RS}${SPACED}\n`),
    ).rejects.toThrow(/record separator/);
    await expect(run(fixSequence, `${RS}{"type":\n`)).rejects.toThrow(FixError);
  });
});
