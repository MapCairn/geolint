// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildContext, LintUsageError } from "../engine/lint.js";
import { rules } from "../engine/rules/index.js";
import { makeSampleDirectory, writePoint } from "../testing/sampleFiles.js";
import { fixedPathFor, fixFile, fixInPlace, planFixInputs } from "./fixFile.js";
import { lintFile } from "./lintFile.js";

let dir: string;

beforeAll(() => {
  dir = makeSampleDirectory("geolint-fix-");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("fixedPathFor", () => {
  it("replaces the extension with .fixed.geojson, next to the file", () => {
    expect(fixedPathFor(path.join("a", "data.geojson"))).toBe(
      path.join("a", "data.fixed.geojson"),
    );
    expect(fixedPathFor("data.json")).toBe("data.fixed.geojson");
    expect(fixedPathFor("data")).toBe("data.fixed.geojson");
  });
});

describe("planFixInputs", () => {
  it("keeps the inputs in order and skips the ones that are fixed copies", () => {
    expect(
      planFixInputs(["b.geojson", "a.fixed.geojson", "c.json"], dir),
    ).toEqual({
      inputs: ["b.geojson", "c.json"],
      skipped: ["a.fixed.geojson"],
    });
  });

  it("refuses two inputs that write the same copy and names both", () => {
    expect(() => planFixInputs(["x.geojson", "x.json"], dir)).toThrow(
      /x[.]fixed[.]geojson for both x[.]geojson and x[.]json/,
    );
    expect(() =>
      planFixInputs(["x.geojson", path.join(dir, "x.json")], dir),
    ).toThrow(LintUsageError);
  });

  it("tells files with the same name in different folders apart", () => {
    expect(
      planFixInputs(
        [path.join("a", "x.geojson"), path.join("b", "x.geojson")],
        dir,
      ).inputs,
    ).toHaveLength(2);
  });

  it("sees through a relative and an absolute spelling of the same copy", () => {
    expect(() =>
      planFixInputs(["x.geojson", path.join(dir, "x.json")], dir),
    ).toThrow(/for both/);
  });
});

describe("fixFile", () => {
  it("writes many copies into one folder at once and leaves nothing beside them but the originals", async () => {
    const folder = path.join(dir, "concurrent");
    mkdirSync(folder);
    const names = Array.from({ length: 12 }, (_, index) => `file-${index}`);
    for (const name of names) {
      writePoint(path.join(folder, `${name}.geojson`), [1.123456789, 2]);
    }
    const context = await buildContext({});
    const outcomes = await Promise.all(
      names.map((name) =>
        fixFile(path.join(folder, `${name}.geojson`), context, rules),
      ),
    );
    expect(outcomes.map((outcome) => outcome.written)).toEqual(
      names.map((name) => path.join(folder, `${name}.fixed.geojson`)),
    );
    expect(readdirSync(folder).sort()).toEqual(
      names
        .flatMap((name) => [`${name}.fixed.geojson`, `${name}.geojson`])
        .sort(),
    );
  });

  it("writes nothing, and says why, when no feature needed a repair", async () => {
    const folder = path.join(dir, "nothing-to-fix");
    mkdirSync(folder);
    const file = path.join(folder, "ok.geojson");
    writePoint(file);
    const outcome = await fixFile(file, await buildContext({}), rules);
    expect(outcome.written).toBeUndefined();
    expect(outcome.problem).toBe("no feature needed a repair");
    expect(readdirSync(folder)).toEqual(["ok.geojson"]);
  });

  it("does not use a temporary name that an earlier run, or another one, may be using", async () => {
    const folder = path.join(dir, "decoy");
    mkdirSync(folder);
    const file = path.join(folder, "d.geojson");
    writePoint(file);
    writeFileSync(path.join(folder, "d.fixed.geojson.tmp"), "another run");
    await fixFile(file, await buildContext({}), rules);
    expect(readFileSync(path.join(folder, "d.fixed.geojson.tmp"), "utf8")).toBe(
      "another run",
    );
  });

  it("leaves no work directory after invalid input", async () => {
    const folder = path.join(dir, "invalid-folder");
    mkdirSync(folder);
    writeFileSync(path.join(folder, "bad.geojson"), "{");
    const outcome = await fixFile(
      path.join(folder, "bad.geojson"),
      await buildContext({}),
      rules,
    );
    expect(outcome.written).toBeUndefined();
    expect(readdirSync(folder)).toEqual(["bad.geojson"]);
  });

  it("writes nothing, leaving no work directory, when the copy cannot be moved into place", async () => {
    const folder = path.join(dir, "blocked");
    mkdirSync(folder);
    writePoint(path.join(folder, "b.geojson"), [1.123456789, 2]);
    mkdirSync(path.join(folder, "b.fixed.geojson"));
    // The system decides whether moving a file onto a folder is a failure to
    // place it (an outcome that says why) or an error of its own (thrown).
    const outcome = await fixFile(
      path.join(folder, "b.geojson"),
      await buildContext({}),
      rules,
    ).catch(() => undefined);
    expect(outcome?.written).toBeUndefined();
    expect(readdirSync(folder).sort()).toEqual([
      "b.fixed.geojson",
      "b.geojson",
    ]);
  });

  it("throws, leaving nothing behind, when the folder cannot be written", async () => {
    await expect(
      fixFile(
        path.join(dir, "no-such-folder", "a.geojson"),
        await buildContext({}),
        rules,
      ),
    ).rejects.toThrow(/ENOENT/);
  });

  it("writes the copy for a valid file and removes the temporary file", async () => {
    const file = path.join(dir, "fixable.geojson");
    writePoint(file, [1.123456789, 2]);
    const context = await buildContext({});
    const outcome = await fixFile(file, context, rules);
    expect(outcome.written).toBe(fixedPathFor(file));
    expect(outcome.stats).toEqual({ features: 1, changed: 1 });
    expect(
      JSON.parse(readFileSync(fixedPathFor(file), "utf8")).coordinates[0],
    ).toBe(1.1234568);
  });

  it("writes a large collection in batches", async () => {
    const file = path.join(dir, "large.geojson");
    const feature = JSON.stringify({
      type: "Feature",
      properties: { p: "x".repeat(900) },
      geometry: { type: "Point", coordinates: [1.123456789, 2] },
    });
    writeFileSync(
      file,
      `{"type":"FeatureCollection","features":[${Array(2500).fill(feature).join(",")}]}`,
    );
    const outcome = await fixFile(file, await buildContext({}), rules);
    expect(outcome.stats.features).toBe(2500);
    expect(
      JSON.parse(readFileSync(fixedPathFor(file), "utf8")).features,
    ).toHaveLength(2500);
  });

  it("reports a problem and writes nothing for invalid JSON", async () => {
    const file = path.join(dir, "invalid.geojson");
    writeFileSync(file, "{");
    const outcome = await fixFile(file, await buildContext({}), rules);
    expect(outcome.written).toBeUndefined();
    expect(outcome.problem).toBeDefined();
  });

  it("reports a missing file as a problem and writes nothing", async () => {
    const outcome = await fixFile(
      path.join(dir, "gone.geojson"),
      await buildContext({}),
      rules,
    );
    expect(outcome.written).toBeUndefined();
    expect(outcome.problem).toContain("ENOENT");
  });
});

describe("fixFile into a folder that cannot be written", () => {
  const asRoot = process.platform === "win32" || process.getuid?.() === 0;

  it.skipIf(asRoot)(
    "says why nothing was written instead of blaming the input",
    async () => {
      const folder = path.join(dir, "copy-locked");
      mkdirSync(folder);
      const file = path.join(folder, "a.geojson");
      writePoint(file, [1.123456789, 2]);
      chmodSync(folder, 0o555);
      try {
        const outcome = await fixFile(file, await buildContext({}), rules);
        expect(outcome.written).toBeUndefined();
        expect(outcome.problem).toMatch(/^cannot write the fixed copy: /);
        const result = await lintFile({
          file: "a.geojson",
          path: file,
          regions: [],
          ignore: [],
          fix: true,
        });
        expect(result.report.inputError).toBeUndefined();
        expect(result.report.featureCount).toBe(1);
        expect(result.notes?.[0]).toContain("nothing written");
      } finally {
        chmodSync(folder, 0o755);
      }
    },
  );
});

describe("fixInPlace", () => {
  const messy = '{"type":"Point","coordinates":[1.123456789,2]}';
  const fresh = (name: string, text = messy) => {
    const folder = path.join(dir, name);
    mkdirSync(folder);
    const file = path.join(folder, "a.geojson");
    writeFileSync(file, text);
    return { folder, file };
  };

  it("replaces the file with its repaired text and leaves nothing else beside it", async () => {
    const { folder, file } = fresh("in-place");
    const outcome = await fixInPlace(file, await buildContext({}), rules);
    expect(outcome.written).toBe(realpathSync.native(file));
    expect(readFileSync(file, "utf8")).toContain("1.1234568");
    expect(readdirSync(folder)).toEqual(["a.geojson"]);
  });

  it("leaves the file as it was when no feature needed a repair", async () => {
    const clean = '{"type":"Point","coordinates":[1,2]}';
    const { file } = fresh("in-place-clean", clean);
    const outcome = await fixInPlace(file, await buildContext({}), rules);
    expect(outcome.written).toBeUndefined();
    expect(readFileSync(file, "utf8")).toBe(clean);
  });

  it("leaves the file as it was when the input is cut short", async () => {
    const cut = '{"type":"FeatureCollection","features":[';
    const { folder, file } = fresh("in-place-cut", cut);
    const outcome = await fixInPlace(file, await buildContext({}), rules);
    expect(outcome.written).toBeUndefined();
    expect(readFileSync(file, "utf8")).toBe(cut);
    expect(readdirSync(folder)).toEqual(["a.geojson"]);
  });

  const asRoot = process.platform === "win32" || process.getuid?.() === 0;

  it.skipIf(asRoot)("does not replace a read-only file", async () => {
    const { folder, file } = fresh("in-place-readonly");
    chmodSync(file, 0o444);
    const outcome = await fixInPlace(file, await buildContext({}), rules);
    expect(outcome.written).toBeUndefined();
    expect(outcome.problem).toBe("the file is read-only");
    expect(readFileSync(file, "utf8")).toBe(messy);
    expect(readdirSync(folder)).toEqual(["a.geojson"]);
  });

  it.skipIf(asRoot)(
    "says why, and changes nothing, when the folder cannot be written",
    async () => {
      const { folder, file } = fresh("in-place-locked");
      chmodSync(folder, 0o555);
      try {
        const outcome = await fixInPlace(file, await buildContext({}), rules);
        expect(outcome.written).toBeUndefined();
        expect(outcome.problem).toMatch(/^cannot replace the file: /);
        expect(readFileSync(file, "utf8")).toBe(messy);
      } finally {
        chmodSync(folder, 0o755);
      }
    },
  );

  it("does not replace a file that changed while it was being repaired", async () => {
    const { folder, file } = fresh("in-place-race");
    const touching = rules.map((rule) => ({
      ...rule,
      check: (...args: Parameters<typeof rule.check>) => {
        const later = new Date(Date.now() + 60_000);
        utimesSync(file, later, later);
        return rule.check(...args);
      },
    }));
    const outcome = await fixInPlace(file, await buildContext({}), touching);
    expect(outcome.problem).toBe(
      "the file changed while it was being repaired",
    );
    expect(readFileSync(file, "utf8")).toBe(messy);
    expect(readdirSync(folder)).toEqual(["a.geojson"]);
  });

  it.skipIf(process.platform === "win32")(
    "keeps the file's permissions",
    async () => {
      const { file } = fresh("in-place-mode");
      chmodSync(file, 0o640);
      await fixInPlace(file, await buildContext({}), rules);
      expect(statSync(file).mode & 0o777).toBe(0o640);
    },
  );

  it.skipIf(process.platform === "win32")(
    "writes through a symbolic link and keeps the link",
    async () => {
      const { folder, file } = fresh("in-place-link");
      const link = path.join(folder, "link.geojson");
      symlinkSync(file, link);
      await fixInPlace(link, await buildContext({}), rules);
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect(readFileSync(file, "utf8")).toContain("1.1234568");
    },
  );
});
