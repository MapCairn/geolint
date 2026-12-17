// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VERSION } from "../engine/version.js";

/**
 * Runs the entry point as the process would: on these arguments and this
 * standard input, with standard output collected. A fresh copy of the module
 * is loaded each time, because it runs on import.
 */
async function runBin(
  args: readonly string[],
  stdin = "",
): Promise<{ out: string; code: number | string | null | undefined }> {
  let out = "";
  vi.spyOn(process.stdout, "write").mockImplementation((text) => {
    out += String(text);
    return true;
  });
  vi.spyOn(process, "stdin", "get").mockReturnValue(
    Readable.from([Buffer.from(stdin)]) as unknown as typeof process.stdin,
  );
  process.argv = ["node", "geolint", ...args];
  vi.resetModules();
  await import("./bin.js");
  return { out, code: process.exitCode };
}

describe("the command's entry point", () => {
  const argv = process.argv;
  const exitCode = process.exitCode;

  beforeEach(() => {
    process.exitCode = undefined;
  });

  afterEach(() => {
    process.argv = argv;
    process.exitCode = exitCode;
    vi.restoreAllMocks();
  });

  it("runs the command on the process arguments and sets the exit code", async () => {
    const { out, code } = await runBin(["--version"]);

    expect(out).toContain(VERSION);
    expect(code).toBe(0);
  });

  it("reads standard input from the process when the file is -", async () => {
    const point = { type: "Point", coordinates: [200, 100] };

    const { out, code } = await runBin(["-"], JSON.stringify(point));

    expect(out).toContain("projected-coords");
    expect(code).toBe(2);
  });
});
