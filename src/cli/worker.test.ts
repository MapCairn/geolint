// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeSampleDirectory, writePoint } from "../testing/sampleFiles.js";
import { handle, serve } from "./worker.js";

let dir: string;

beforeAll(() => {
  dir = makeSampleDirectory("geolint-worker-");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the worker's handler", () => {
  it("answers with the report", async () => {
    const reply = await handle({
      index: 4,
      input: {
        file: "a.geojson",
        path: path.join(dir, "a.geojson"),
        regions: [],
        ignore: [],
        severity: {},
      },
    });
    expect(reply).toMatchObject({
      index: 4,
      output: { report: { featureCount: 1 } },
    });
  });

  it("repairs the file itself when the task says to write", async () => {
    const file = path.join(dir, "worker-write.geojson");
    writePoint(file, [1.123456789, 2]);
    await handle({
      index: 0,
      input: {
        file: "worker-write.geojson",
        path: file,
        regions: [],
        ignore: [],
        severity: {},
        fix: "write",
      },
    });
    expect(readFileSync(file, "utf8")).toContain("1.1234568");
  });

  it("answers with a report, not a failure, for a file that cannot be linted", async () => {
    const reply = await handle({
      index: 2,
      input: {
        file: "bad\0",
        path: "bad\0",
        regions: [],
        ignore: [],
        severity: {},
      },
    });
    expect(reply).toMatchObject({
      index: 2,
      output: { report: { inputError: expect.anything() } },
    });
  });

  it("answers with a failure message when the lint throws", async () => {
    const reply = await handle({
      index: 1,
      input: {
        file: "x",
        path: "x",
        regions: [],
        ignore: ["nope"],
        severity: {},
      },
    });
    expect(reply).toMatchObject({
      index: 1,
      failure: expect.stringContaining("Unknown rule"),
    });
  });
});

describe("serve", () => {
  it("answers each request that arrives on the port, on the same port", async () => {
    const { port1, port2 } = new MessageChannel();
    serve(port1);
    const reply = new Promise((resolve) => port2.once("message", resolve));

    port2.postMessage({
      index: 7,
      input: {
        file: "a.geojson",
        path: path.join(dir, "a.geojson"),
        regions: [],
        ignore: [],
        severity: {},
      },
    });

    expect(await reply).toMatchObject({
      index: 7,
      output: { report: { featureCount: 1 } },
    });
    port1.close();
    port2.close();
  });

  it("does nothing when there is no port, as outside a worker thread", () => {
    expect(() => serve(null)).not.toThrow();
  });
});
