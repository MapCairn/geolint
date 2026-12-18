// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeSampleDirectory } from "../testing/sampleFiles.js";
import { type FileTask, lintFile } from "./lintFile.js";

let dir: string;

beforeAll(() => {
  dir = makeSampleDirectory("geolint-lint-");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("lintFile", () => {
  const task = (file: string) => ({
    file,
    path: path.join(dir, file),
    regions: [],
    ignore: [],
    severity: {},
  });

  it("needs the severity map, which the command always sends", () => {
    // @ts-expect-error: `severity` is required, so typecheck fails if it becomes optional again.
    const missing: FileTask = { file: "a", path: "a", regions: [], ignore: [] };
    expect(missing.severity).toBeUndefined();
  });

  it("lints a file", async () => {
    const result = await lintFile(task("a.geojson"));
    expect(result.report.featureCount).toBe(1);
    expect(result.notes).toEqual([]);
  });

  it("turns a missing file or a directory into an input error", async () => {
    expect(
      (await lintFile(task("gone.geojson"))).report.inputError,
    ).toBeDefined();
    expect((await lintFile(task("nested"))).report.inputError).toBeDefined();
  });

  it("only lints for the 1.x `fix: false`, and writes no copy", async () => {
    const result = await lintFile({
      ...task("a.geojson"),
      // @ts-expect-error: `fix` is "copy" or "write" since 2.0.0; a 1.x caller may still send false.
      fix: false,
    });
    expect(result.file).toBe("a.geojson");
    expect(result.notes).toEqual([]);
    expect(existsSync(path.join(dir, "a.fixed.geojson"))).toBe(false);
  });

  it("turns a file system failure while writing the fixed copy into an input error too", async () => {
    const result = await lintFile({
      ...task(path.join("no-such-folder", "a.geojson")),
      fix: "copy",
    });
    expect(result.file).toBe(path.join("no-such-folder", "a.geojson"));
    expect(result.report.inputError?.message).toContain("ENOENT");
    expect(result.report.featureCount).toBe(0);
  });

  it("keeps a failure it did not expect as that file's input error", async () => {
    const result = await lintFile(task("bad\0name.geojson"));
    expect(result.file).toBe("bad\0name.geojson");
    expect(result.report.inputError?.message).toContain("null bytes");
    expect(result.report.featureCount).toBe(0);
  });

  it("does not hide an error that is not a file system error", async () => {
    await expect(
      lintFile({ ...task("a.geojson"), ignore: ["no-such-rule"] }),
    ).rejects.toThrow(/Unknown rule/);
  });
});
