// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeSampleDirectory } from "../testing/sampleFiles.js";
import { expandInputs, fileChunks, NoMatchError, STDIN } from "./files.js";

let dir: string;

beforeAll(() => {
  dir = makeSampleDirectory("geolint-files-");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("expandInputs", () => {
  it("keeps plain paths and - as they are, once each", async () => {
    expect(
      await expandInputs(["x.geojson", STDIN, "x.geojson", STDIN], dir),
    ).toEqual(["x.geojson", STDIN]);
  });

  it("reads a file once however its path is written", async () => {
    const absolute = path.join(dir, "x.geojson");
    expect(
      await expandInputs(
        ["x.geojson", "./x.geojson", absolute, "sub/../x.geojson"],
        dir,
      ),
    ).toEqual(["x.geojson"]);
  });

  it("expands a glob, sorted, and a recursive glob", async () => {
    expect(await expandInputs(["*.geojson"], dir)).toEqual([
      "a.geojson",
      "b.geojson",
    ]);
    expect(await expandInputs(["**/*.geojson"], dir)).toEqual([
      "a.geojson",
      "b.geojson",
      path.join("nested", "c.geojson"),
    ]);
  });

  describe("an argument with glob characters in it", () => {
    let folder: string;
    const point = '{"type":"Point","coordinates":[1,2]}';

    beforeAll(() => {
      folder = path.join(dir, "glob-names");
      mkdirSync(folder);
      for (const name of [
        "a.geojson",
        "b.geojson",
        "data[1].geojson",
        "{a,b}.geojson",
      ]) {
        writeFileSync(path.join(folder, name), point);
      }
    });

    it("is a path when it names a file that exists", async () => {
      for (const name of ["data[1].geojson", "{a,b}.geojson"]) {
        expect(await expandInputs([name], folder)).toEqual([name]);
      }
    });

    it.skipIf(process.platform === "win32")(
      "is a path for a name with * and ?, which Windows does not allow",
      async () => {
        for (const name of ["all*.geojson", "what?.geojson"]) {
          writeFileSync(path.join(folder, name), point);
          expect(await expandInputs([name], folder)).toEqual([name]);
        }
      },
    );

    it("is a glob when nothing of that name exists, and is refused when it matches nothing", async () => {
      expect(await expandInputs(["[ab].geojson"], folder)).toEqual([
        "a.geojson",
        "b.geojson",
      ]);
      await expect(expandInputs(["[xy].geojson"], folder)).rejects.toThrow(
        NoMatchError,
      );
    });
  });

  it("refuses a glob that matches nothing", async () => {
    await expect(expandInputs(["*.nothing"], dir)).rejects.toThrow(
      NoMatchError,
    );
  });
});

describe("fileChunks", () => {
  it("streams the bytes of a file", async () => {
    let size = 0;
    for await (const chunk of fileChunks(path.join(dir, "a.geojson"))) {
      size += chunk.length;
    }
    expect(size).toBe(readFileSync(path.join(dir, "a.geojson")).length);
  });
});
