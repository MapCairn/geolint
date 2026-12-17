// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeSampleDirectory } from "../testing/sampleFiles.js";
import { mapInThreads } from "./pool.js";

let dir: string;

beforeAll(() => {
  dir = makeSampleDirectory("geolint-pool-");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("mapInThreads", () => {
  function worker(name: string, body: string): URL {
    const file = path.join(dir, name);
    writeFileSync(
      file,
      `import { parentPort } from "node:worker_threads";\nparentPort.on("message", (request) => {\n${body}\n});\n`,
    );
    return pathToFileURL(file);
  }

  it("returns outputs in input order, whichever finishes first", async () => {
    const url = worker(
      "echo.mjs",
      "setTimeout(() => parentPort.postMessage({ index: request.index, output: request.input * 2 }), request.input === 1 ? 60 : 0);",
    );
    expect(await mapInThreads<number, number>(url, [1, 2, 3, 4, 5], 3)).toEqual(
      [2, 4, 6, 8, 10],
    );
  });

  it("uses no more threads than there are inputs, and returns at once for none", async () => {
    const url = worker(
      "echo2.mjs",
      "parentPort.postMessage({ index: request.index, output: request.input });",
    );
    expect(await mapInThreads<number, number>(url, [7], 8)).toEqual([7]);
    expect(await mapInThreads<number, number>(url, [], 4)).toEqual([]);
  });

  it("rejects when a worker answers with a failure", async () => {
    const url = worker(
      "fail.mjs",
      'parentPort.postMessage({ index: request.index, failure: "it broke" });',
    );
    await expect(mapInThreads(url, [1, 2], 2)).rejects.toThrow("it broke");
  });

  it("rejects when a worker throws, and when one exits early", async () => {
    const throws = worker("throws.mjs", 'throw new Error("boom");');
    await expect(mapInThreads(throws, [1], 1)).rejects.toThrow("boom");
    const exits = worker("exits.mjs", "process.exit(3);");
    await expect(mapInThreads(exits, [1], 1)).rejects.toThrow(/exit code 3/);
  });

  it("rejects when a worker exits cleanly without answering", async () => {
    const quits = worker("quits.mjs", "process.exit(0);");
    await expect(mapInThreads(quits, [1, 2], 2)).rejects.toThrow(
      /stopped before it answered/,
    );
  });
});
