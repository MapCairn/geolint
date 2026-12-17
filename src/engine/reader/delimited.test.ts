// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import type { InputError, SourceFeature } from "../types.js";
import { geoJsonSequenceReader, ndjsonReader } from "./delimited.js";

const encoder = new TextEncoder();
const RS = "\u001e";

async function* fromChunks(
  chunks: readonly Uint8Array[],
): AsyncGenerator<Uint8Array> {
  for (const chunk of chunks) {
    yield chunk;
  }
}

/** The text cut into pieces of `size` bytes, to prove that a boundary can fall anywhere. */
function inPieces(text: string, size: number): Uint8Array[] {
  const bytes = encoder.encode(text);
  const pieces: Uint8Array[] = [];
  for (let start = 0; start < bytes.length; start += size) {
    pieces.push(bytes.subarray(start, start + size));
  }
  return pieces;
}

interface Outcome {
  readonly features: SourceFeature[];
  readonly error: InputError | undefined;
  readonly rootType: string | undefined;
  readonly hasFeatures: boolean;
}

async function run(
  reader: typeof ndjsonReader,
  text: string,
  size?: number,
): Promise<Outcome> {
  const chunks =
    size === undefined ? [encoder.encode(text)] : inPieces(text, size);
  const result = reader.read(fromChunks(chunks));
  const features: SourceFeature[] = [];
  for await (const feature of result.features) {
    features.push(feature);
  }
  const { document, error } = await result.done;
  return {
    features,
    error,
    rootType: document.rootType,
    hasFeatures: document.hasFeatures,
  };
}

const A = '{"type":"Feature","properties":null,"geometry":null}';
const B = '{"type":"Feature","properties":{"n":2},"geometry":null}';

describe("the newline-delimited reader", () => {
  it("names its format", () => {
    expect(ndjsonReader.format).toBe("ndjson");
  });

  it("yields one feature a line, indexed from 0, with the pointer of the equivalent collection", async () => {
    const outcome = await run(ndjsonReader, `${A}\n${B}\n`);
    expect(outcome.error).toBeUndefined();
    expect(outcome.features.map((f) => f.index)).toEqual([0, 1]);
    expect(outcome.features[1]?.value).toEqual(JSON.parse(B));
    expect(outcome.features[1]?.toDocumentPointer("/geometry")).toBe(
      "/features/1/geometry",
    );
  });

  it("describes the input as a feature collection, so the document rules see what a collection would give", async () => {
    const outcome = await run(ndjsonReader, `${A}\n`);
    expect(outcome.rootType).toBe("FeatureCollection");
    expect(outcome.hasFeatures).toBe(true);
  });

  it("gives the line and column where each feature starts", async () => {
    const outcome = await run(ndjsonReader, `${A}\n\n  ${B}`);
    expect(outcome.features.map((f) => f.place)).toEqual([
      { line: 1, column: 1 },
      { line: 3, column: 3 },
    ]);
  });

  it("skips blank lines and reads CRLF line ends and a missing last line end", async () => {
    const outcome = await run(ndjsonReader, `${A}\r\n\r\n   \r\n${B}`);
    expect(outcome.error).toBeUndefined();
    expect(outcome.features).toHaveLength(2);
  });

  it("reads an empty input, and one of blank lines, as no features", async () => {
    for (const text of ["", "\n\n  \n"]) {
      const outcome = await run(ndjsonReader, text);
      expect(outcome.error).toBeUndefined();
      expect(outcome.features).toEqual([]);
    }
  });

  it("reads the same whatever the chunk boundaries, including inside a multi-byte character and a byte order mark", async () => {
    const text = `﻿{"type":"Feature","properties":{"name":"Zürich ☃"},"geometry":null}\n${B}\n`;
    const whole = await run(ndjsonReader, text);
    expect(whole.error).toBeUndefined();
    expect(whole.features.map((f) => f.place)).toEqual([
      { line: 1, column: 1 },
      { line: 2, column: 1 },
    ]);
    for (const size of [1, 2, 3, 7]) {
      const pieces = await run(ndjsonReader, text, size);
      expect(pieces.features.map((f) => f.value)).toEqual(
        whole.features.map((f) => f.value),
      );
      expect(pieces.features.map((f) => f.place)).toEqual(
        whole.features.map((f) => f.place),
      );
    }
  });

  it("passes a line that is not a feature on to the rules unchanged", async () => {
    const bare = '{"type":"Point","coordinates":[1,2]}';
    const outcome = await run(ndjsonReader, `${bare}\n[1]\n`);
    expect(outcome.features.map((f) => f.value)).toEqual([
      JSON.parse(bare),
      [1],
    ]);
  });

  it("ends at a bad line with its line number, after the features before it", async () => {
    const outcome = await run(ndjsonReader, `${A}\n\n{"type":\n${B}\n`);
    expect(outcome.features).toHaveLength(1);
    expect(outcome.error?.message).toBe("Invalid JSON in line 3.");
    expect(outcome.error?.offset).toBe(A.length + 2);
  });

  it("says what a mis-chosen format is when the first line is not a value of its own", async () => {
    const outcome = await run(
      ndjsonReader,
      '{\n  "type": "FeatureCollection"\n}',
    );
    expect(outcome.features).toEqual([]);
    expect(outcome.error?.message).toMatch(/^Invalid JSON in line 1\./);
    expect(outcome.error?.message).toMatch(/one complete value on each line/);
  });

  it("reports invalid UTF-8 with its line", async () => {
    const result = ndjsonReader.read(
      fromChunks([
        encoder.encode(`${A}\n`),
        new Uint8Array([0x7b, 0xff, 0x7d, 0x0a]),
      ]),
    );
    for await (const _feature of result.features) {
      // consumed
    }
    expect((await result.done).error?.message).toBe("Invalid UTF-8 in line 2.");
  });

  it("stops reading the input when the consumer stops early", async () => {
    let closed = false;
    async function* source(): AsyncGenerator<Uint8Array> {
      try {
        yield encoder.encode(`${A}\n`);
        yield encoder.encode(`${B}\n`);
      } finally {
        closed = true;
      }
    }
    const result = ndjsonReader.read(source());
    for await (const _feature of result.features) {
      break;
    }
    await result.done;
    expect(closed).toBe(true);
  });
});

describe("the GeoJSON text sequence reader", () => {
  it("names its format", () => {
    expect(geoJsonSequenceReader.format).toBe("geojson-seq");
  });

  it("splits on the record separator, so a record may span lines", async () => {
    const pretty =
      '{\n  "type": "Feature",\n  "properties": null,\n  "geometry": null\n}\n';
    const outcome = await run(
      geoJsonSequenceReader,
      `${RS}${pretty}${RS}${B}\n`,
    );
    expect(outcome.error).toBeUndefined();
    expect(outcome.features.map((f) => f.value)).toEqual([
      JSON.parse(pretty),
      JSON.parse(B),
    ]);
    expect(outcome.features.map((f) => f.place)).toEqual([
      { line: 1, column: 2 },
      { line: 6, column: 2 },
    ]);
  });

  it("gives the same features whatever the chunk boundaries", async () => {
    const text = `${RS}${A}\n${RS}\n${RS}${B}\n`;
    const whole = await run(geoJsonSequenceReader, text);
    expect(whole.features).toHaveLength(2);
    for (const size of [1, 2, 5]) {
      const pieces = await run(geoJsonSequenceReader, text, size);
      expect(pieces.features.map((f) => f.place)).toEqual(
        whole.features.map((f) => f.place),
      );
    }
  });

  it("places a record whose text starts on a later line than its separator", async () => {
    const outcome = await run(geoJsonSequenceReader, `${RS}\n  ${A}\n`);
    expect(outcome.features.map((f) => f.place)).toEqual([
      { line: 2, column: 3 },
    ]);
  });

  it("reads an empty input as no features", async () => {
    const outcome = await run(geoJsonSequenceReader, "");
    expect(outcome.error).toBeUndefined();
    expect(outcome.features).toEqual([]);
  });

  it("reports a bad record with the line it starts on", async () => {
    const outcome = await run(
      geoJsonSequenceReader,
      `${RS}${A}\n${RS}{"type"\n`,
    );
    expect(outcome.features).toHaveLength(1);
    expect(outcome.error?.message).toBe(
      "Invalid JSON in the record at line 2.",
    );
  });

  it("refuses text before the first record separator, saying what a sequence needs", async () => {
    const outcome = await run(geoJsonSequenceReader, `${A}\n`);
    expect(outcome.features).toEqual([]);
    expect(outcome.error?.message).toBe(
      "A GeoJSON text sequence starts each record with a record separator (U+001E), and line 1 does not.",
    );
  });
});
