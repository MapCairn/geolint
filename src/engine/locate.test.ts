// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { locatePointers, locatePointersIn } from "./locate.js";

const encoder = new TextEncoder();

async function* chunked(
  bytes: Uint8Array,
  sizes: readonly number[],
): AsyncGenerator<Uint8Array> {
  let start = 0;
  for (let index = 0; start < bytes.length; index++) {
    const size = sizes[index % sizes.length] ?? bytes.length;
    yield bytes.slice(start, start + size);
    start += size;
  }
}

/** Where each pointer is in the text, with the input given in chunks of these sizes. */
async function locate(
  text: string,
  pointers: string[],
  sizes: readonly number[] = [Number.MAX_SAFE_INTEGER],
) {
  const found = await locatePointers(
    chunked(encoder.encode(text), sizes),
    new Set(pointers),
  );
  return Object.fromEntries(
    pointers.map((pointer) => {
      const place = found.get(pointer);
      return [pointer, place && `${place.line}:${place.column}`];
    }),
  );
}

const DOCUMENT = `{
  "type": "FeatureCollection",
  "features": [
    {"type": "Feature", "geometry": {"type": "Point", "coordinates": [18.4, -33.9]}},
    {"type": "Feature", "geometry": null, "properties": {"a/b": [true, false, null, "x"]}}
  ]
}`;

describe("locatePointers", () => {
  it("gives the line and column of the first byte of each value", async () => {
    expect(
      await locate(DOCUMENT, [
        "",
        "/type",
        "/features",
        "/features/0",
        "/features/0/geometry",
        "/features/0/geometry/coordinates",
        "/features/0/geometry/coordinates/0",
        "/features/0/geometry/coordinates/1",
        "/features/1/geometry",
        "/features/1/properties/a~1b/0",
        "/features/1/properties/a~1b/2",
        "/features/1/properties/a~1b/3",
      ]),
    ).toEqual({
      "": "1:1",
      "/type": "2:11",
      "/features": "3:15",
      "/features/0": "4:5",
      "/features/0/geometry": "4:37",
      "/features/0/geometry/coordinates": "4:70",
      "/features/0/geometry/coordinates/0": "4:71",
      "/features/0/geometry/coordinates/1": "4:77",
      "/features/1/geometry": "5:37",
      "/features/1/properties/a~1b/0": "5:66",
      "/features/1/properties/a~1b/2": "5:79",
      "/features/1/properties/a~1b/3": "5:85",
    });
  });

  it("resolves a pointer to a member that is not there to the nearest value that is", async () => {
    expect(
      await locate(DOCUMENT, [
        "/features/0/missing",
        "/features/0/geometry/coordinates/9",
        "/nothing/at/all",
      ]),
    ).toEqual({
      "/features/0/missing": "4:5",
      "/features/0/geometry/coordinates/9": "4:70",
      "/nothing/at/all": "1:1",
    });
  });

  it("matches keys with escapes and the escaped characters of a pointer", async () => {
    const text = '{"a\\u002fb": 1, "t~x": 2, "q\\"": 3, "plain": 4}';
    expect(await locate(text, ["/a~1b", "/t~0x", '/q"', "/plain"])).toEqual({
      "/a~1b": "1:14",
      "/t~0x": "1:24",
      '/q"': "1:34",
      "/plain": "1:46",
    });
  });

  it("takes the first of a repeated key, whatever the chunks", async () => {
    for (const sizes of [[1000], [1], [3]]) {
      expect(await locate('{"a": 1, "a": 22}', ["/a"], sizes)).toEqual({
        "/a": "1:7",
      });
    }
  });

  it("counts a line end once for a carriage return and a line feed", async () => {
    expect(
      await locate('{\r\n  "a": 1,\r\n  "b": 2\r\n}', ["/a", "/b"]),
    ).toEqual({ "/a": "2:8", "/b": "3:8" });
  });

  it("counts Unicode code points, not bytes, and ignores a byte order mark", async () => {
    const text = '﻿{"é": "ö😀", "b": 1}';
    expect(await locate(text, ["", "/é", "/b"])).toEqual({
      "": "1:1",
      "/é": "1:7",
      "/b": "1:18",
    });
  });

  it("is not thrown by braces, brackets and commas inside strings, or by escapes", async () => {
    const text = '{"s": "}]\\",{[", "t": [1, [2, {"u": 3}]]}';
    expect(await locate(text, ["/t/1/1/u", "/t/0"])).toEqual({
      "/t/1/1/u": "1:37",
      "/t/0": "1:24",
    });
  });

  it("finds the same places however the input is split into chunks", async () => {
    const pointers = [
      "/features/0/geometry/coordinates/1",
      "/features/1/properties/a~1b/3",
      "/features/1/geometry",
    ];
    const whole = await locate(DOCUMENT, pointers);
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 1, max: 40 }), { minLength: 1 }),
        async (sizes) => {
          expect(await locate(DOCUMENT, pointers, sizes)).toEqual(whole);
        },
      ),
    );
    expect(await locate(DOCUMENT, pointers, [1])).toEqual(whole);
  });

  it("splits a multi-byte character across chunks without counting it twice", async () => {
    const text = '{"a": "😀😀", "b": 1}';
    expect(await locate(text, ["/b"], [1])).toEqual(await locate(text, ["/b"]));
  });

  it("stops reading once every pointer has a place", async () => {
    let chunksRead = 0;
    async function* counted(): AsyncGenerator<Uint8Array> {
      for (const piece of ['{"a": 1,', ' "b": 2,', ' "c": 3}']) {
        chunksRead += 1;
        yield encoder.encode(piece);
      }
    }
    const found = await locatePointers(counted(), new Set(["/a"]));
    expect(found.get("/a")).toEqual({ line: 1, column: 7 });
    expect(chunksRead).toBe(1);
  });

  it("finds what it can in input that is not valid JSON", async () => {
    expect(await locate('{"a": 1, "b": [1, 2', ["/a", "/b/1", "/c"])).toEqual({
      "/a": "1:7",
      "/b/1": "1:19",
      "/c": "1:1",
    });
  });

  it("does not match a member whose name is not valid JSON, and falls back to the value above", async () => {
    expect(await locate('{"a\\x": 1, "b": 2}', ["/b", "/a"])).toEqual({
      "/b": "1:17",
      "/a": "1:1",
    });
  });

  it("ignores a comma, a colon or a second value outside the first value", async () => {
    expect(await locate(': {"a": 1}', ["/a"])).toEqual({ "/a": "1:9" });
    expect(await locate('1, {"a": 1}', ["/a"])).toEqual({ "/a": "1:1" });
    expect(await locate('{} {"a": 1}', ["/a"])).toEqual({ "/a": "1:1" });
  });

  it("gives nothing for an empty input or no pointers", async () => {
    expect(await locate("", ["/a"])).toEqual({ "/a": undefined });
    expect(await locate("   ", [""])).toEqual({ "": undefined });
    const none = await locatePointers(
      chunked(encoder.encode("{}"), [1]),
      new Set(),
    );
    expect(none.size).toBe(0);
  });
});

describe("locatePointersIn", () => {
  it("finds the places in a text already in memory, and nothing for no pointers", () => {
    const bytes = encoder.encode('{"a": [1, 2]}');

    expect(locatePointersIn(bytes, new Set(["/a/1"])).get("/a/1")).toEqual({
      line: 1,
      column: 11,
    });
    expect(locatePointersIn(bytes, new Set()).size).toBe(0);
  });
});
