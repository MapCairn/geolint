// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

import { EventEmitter } from "node:events";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Run, runCli } from "../testing/runCli.js";
import { type CliIo, FORMATS, formatRules, main } from "./main.js";

const point = (coordinates: number[]) => ({
  type: "Feature",
  properties: {},
  geometry: { type: "Point", coordinates },
});
const collection = (...features: unknown[]) =>
  JSON.stringify({ type: "FeatureCollection", features });

const CLEAN = collection(point([18.4, -33.9]));
/** A closed ring that runs clockwise: a warning, nothing worse. */
const CLOCKWISE = collection({
  type: "Feature",
  properties: {},
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
        [0, 0],
      ],
    ],
  },
});
/** A bow-tie: a ring that crosses itself, an error. */
const BOWTIE = collection({
  type: "Feature",
  properties: {},
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [0.5, 0.5],
        [1.5, 1.5],
        [1.5, 0.5],
        [0.5, 1.5],
        [0.5, 0.5],
      ],
    ],
  },
});

/** A stream that is always full: each write returns false and drains on the next turn of the event loop. */
class FullStream extends EventEmitter {
  readonly writes: string[] = [];
  overlapped = false;
  private waiting = false;

  write(text: string): boolean {
    this.overlapped ||= this.waiting;
    this.writes.push(text);
    this.waiting = true;
    setImmediate(() => {
      this.waiting = false;
      this.emit("drain");
    });
    return false;
  }
}

/** A worker script that does not exist: the tests that lint several files in one go use `--jobs 1`, or name their own worker. */
const NO_WORKER = new URL("./no-worker.mjs", import.meta.url);

describe("the command", () => {
  let dir: string;

  const run = (args: string[], stdin = ""): Promise<Run> =>
    runCli(args, dir, stdin);

  it("waits for a full standard output to drain before it writes more", async () => {
    const many = collection(
      ...Array.from({ length: 700 }, (_, index) => ({
        type: "Feature",
        properties: { index },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [0, 0],
              [0, 1],
              [1, 1],
              [1, 0],
              [0, 0],
            ],
          ],
        },
      })),
    );
    const stdout = new FullStream();

    const code = await main(["-"], {
      stdout,
      stderr: { write: () => undefined },
      stdin: () =>
        (async function* () {
          yield new TextEncoder().encode(many);
        })(),
      cwd: dir,
      workerUrl: NO_WORKER,
    });

    expect(code).toBe(1);
    expect(stdout.writes.length).toBeGreaterThan(1);
    expect(stdout.overlapped).toBe(false);
    expect(stdout.writes.join("").split("\n").length).toBeGreaterThan(700);
  });

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "geolint-cli-"));
    writeFileSync(path.join(dir, "clean.geojson"), CLEAN);
    writeFileSync(path.join(dir, "clockwise.geojson"), CLOCKWISE);
    writeFileSync(path.join(dir, "bowtie.geojson"), BOWTIE);
    writeFileSync(
      path.join(dir, "broken.geojson"),
      '{"type":"FeatureCollection","features":[',
    );
    mkdirSync(path.join(dir, "many"));
    for (const name of ["b", "a", "c"]) {
      writeFileSync(path.join(dir, "many", `${name}.geojson`), BOWTIE);
    }
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  describe("information", () => {
    it("prints help and exits 0", async () => {
      const result = await run(["--help"]);
      expect(result.code).toBe(0);
      expect(result.out).toContain("Usage: geolint");
    });

    it("lists the rules with --rules", async () => {
      const result = await run(["--rules"]);
      expect(result.code).toBe(0);
      expect(result.out).toBe(formatRules());
      expect(result.out).toContain("winding-order");
      expect(result.out).toContain("fixable");
    });
  });

  describe("exit codes", () => {
    it("is 0 for a clean file", async () => {
      const result = await run(["clean.geojson"]);
      expect(result.code).toBe(0);
      expect(result.out).toContain("0 errors, 0 warnings");
    });

    it("is 1 for warnings only", async () => {
      expect((await run(["clockwise.geojson"])).code).toBe(1);
    });

    it("is 2 for an error", async () => {
      const result = await run(["bowtie.geojson"]);
      expect(result.code).toBe(2);
      expect(result.out).toContain("self-intersection");
    });

    it("is 3 for a missing file, invalid JSON and no input", async () => {
      expect((await run(["missing.geojson"])).code).toBe(3);
      const broken = await run(["broken.geojson"]);
      expect(broken.code).toBe(3);
      expect(broken.out).toContain("invalid-input");
      const none = await run([]);
      expect(none.code).toBe(3);
      expect(none.err).toContain("no input given");
    });

    it("is 3 for a request it cannot understand, and says why on standard error", async () => {
      for (const [args, message] of [
        [["--nope", "clean.geojson"], "Unknown option"],
        [["--format", "xml", "clean.geojson"], "Unknown format xml"],
        [["--jobs", "0", "clean.geojson"], "--jobs needs"],
        [["--jobs", "x", "clean.geojson"], "--jobs needs"],
        [["--ignore", "no-such-rule", "clean.geojson"], "Unknown rule id"],
        [["--region", "QQ", "clean.geojson"], "No outline for region QQ"],
        [["nothing/*.geojson"], "No file matches"],
        [["--fix", "-"], "cannot be used with standard input"],
      ] as const) {
        const result = await run([...args]);
        expect(result.code).toBe(3);
        expect(result.err).toContain(message);
      }
    });
  });

  describe("an unexpected failure", () => {
    const runWith = (args: string[], overrides: Partial<CliIo>): Promise<Run> =>
      runCli(args, dir, "", overrides);

    it("is exit 3 with one line on standard error when standard input cannot be opened", async () => {
      const result = await runWith(["-"], {
        stdin: () => {
          throw new Error("no standard input");
        },
      });
      expect(result.code).toBe(3);
      expect(result.err).toBe("geolint: unexpected error: no standard input\n");
      expect(result.out).toBe("");
    });

    it("describes a failure that is not an Error by its text", async () => {
      const result = await runWith(["-"], {
        stdin: () => {
          throw "plain text";
        },
      });
      expect(result.code).toBe(3);
      expect(result.err).toBe("geolint: unexpected error: plain text\n");
    });

    it("reports a stream that fails part-way as unreadable input, as before", async () => {
      const result = await runWith(["-"], {
        stdin: () =>
          (async function* () {
            yield new TextEncoder().encode('{"type":');
            throw new Error("the pipe broke");
          })(),
      });
      expect(result.code).toBe(3);
      expect(result.out).toContain("invalid-input");
    });

    it("is exit 3 when a worker thread fails", async () => {
      const workerFile = path.join(dir, "throwing-worker.mjs");
      writeFileSync(
        workerFile,
        [
          'import { parentPort } from "node:worker_threads";',
          'parentPort.on("message", () => { throw new Error("worker blew up"); });',
        ].join("\n"),
      );
      const result = await runWith(
        ["--jobs", "2", "clean.geojson", "clockwise.geojson"],
        { workerUrl: pathToFileURL(workerFile) },
      );
      expect(result.code).toBe(3);
      expect(result.err).toContain("geolint: unexpected error:");
      expect(result.err).toContain("worker blew up");
    });

    it("says in the help that exit 3 covers it", async () => {
      expect((await run(["--help"])).out).toContain("unexpected failure");
    });
  });

  describe("formats", () => {
    it("knows text, json, sarif and github", () => {
      expect(FORMATS).toEqual(["text", "json", "sarif", "github"]);
    });

    it("writes JSON with a summary", async () => {
      const parsed = JSON.parse(
        (await run(["--format", "json", "bowtie.geojson"])).out,
      );
      expect(parsed.version).toBe(1);
      expect(parsed.files[0].file).toBe("bowtie.geojson");
      expect(parsed.summary.errors).toBeGreaterThan(0);
    });

    it("writes SARIF", async () => {
      const parsed = JSON.parse(
        (await run(["--format", "sarif", "bowtie.geojson"])).out,
      );
      expect(parsed.version).toBe("2.1.0");
      expect(parsed.runs[0].results.length).toBeGreaterThan(0);
    });
  });

  describe("inputs", () => {
    it("reads standard input with -", async () => {
      const result = await run(["-"], BOWTIE);
      expect(result.code).toBe(2);
      expect(result.out).toContain("<stdin>:");
    });

    it("expands a glob in sorted order, and the order follows the arguments", async () => {
      const result = await run([
        "--jobs",
        "1",
        "many/*.geojson",
        "clean.geojson",
      ]);
      const files = [...result.out.matchAll(/^(\S+\.geojson):/gm)].map(
        (match) => match[1],
      );
      const firstSeen = [...new Set(files)];
      expect(firstSeen).toEqual([
        path.join("many", "a.geojson"),
        path.join("many", "b.geojson"),
        path.join("many", "c.geojson"),
      ]);
    });

    it("lints a file given twice once", async () => {
      const result = await run(["bowtie.geojson", "bowtie.geojson"]);
      expect(result.out).toContain("in 1 file.");
    });
  });

  describe("options", () => {
    it("leaves out an ignored rule", async () => {
      const result = await run([
        "--ignore",
        "self-intersection",
        "--ignore",
        "winding-order",
        "bowtie.geojson",
      ]);
      expect(result.out).not.toContain("self-intersection");
    });

    it("accepts a region and checks it", async () => {
      expect((await run(["--region", "za", "clean.geojson"])).code).toBe(0);
    });

    it("lints several files in worker threads and keeps the order of the arguments", async () => {
      const workerFile = path.join(dir, "fake-worker.mjs");
      writeFileSync(
        workerFile,
        [
          'import { parentPort } from "node:worker_threads";',
          'parentPort.on("message", ({ index, input }) => {',
          "  const delay = input.file.startsWith('slow') ? 80 : 0;",
          "  setTimeout(() => parentPort.postMessage({ index, output: { file: input.file, report: { findings: [], featureCount: index, inputError: undefined } } }), delay);",
          "});",
        ].join("\n"),
      );
      let out = "";
      const code = await main(
        ["--jobs", "3", "--format", "json", "slow-a", "b", "c", "slow-d"],
        {
          stdout: {
            write: (text) => {
              out += text;
            },
          },
          stderr: { write: () => undefined },
          stdin: () => (async function* () {})(),
          cwd: dir,
          workerUrl: pathToFileURL(workerFile),
        },
      );
      expect(code).toBe(0);
      const files = JSON.parse(out).files.map(
        (entry: { file: string; featureCount: number }) => [
          entry.file,
          entry.featureCount,
        ],
      );
      expect(files).toEqual([
        ["slow-a", 0],
        ["b", 1],
        ["c", 2],
        ["slow-d", 3],
      ]);
    });
  });

  describe("standard error", () => {
    const ESC = "\u001b";

    it("escapes control characters in an argument it echoes", async () => {
      const result = await run([`missing${ESC}[2J*.geojson`]);
      expect(result.code).toBe(3);
      expect(result.err).toBe(
        "geolint: No file matches missing\\x1b[2J*.geojson.\n",
      );
    });

    it("escapes control characters from invalid JSON that --fix quotes", async () => {
      writeFileSync(
        path.join(dir, "escape.geojson"),
        `{"type":"Point","coordinates":[1,${ESC}2]}`,
      );
      const result = await run(["--fix", "escape.geojson"]);
      expect(result.err).toContain("escape.geojson: nothing written");
      // The message quotes the input around the bad token, escaped.
      expect(result.err).toContain("[1,\\x1b2]");
      expect(result.err).not.toContain(ESC);
      expect(result.err.split("\n")).toHaveLength(2);
    });

    it.skipIf(process.platform === "win32")(
      "escapes control characters in a file name, so a note stays on one line",
      async () => {
        const name = `odd${ESC}[2J\nname.geojson`;
        writeFileSync(
          path.join(dir, name),
          '{"type":"Point","coordinates":[1,2]}',
        );
        const result = await run(["--fix", name]);
        expect(result.code).toBe(0);
        expect(result.err).toBe(
          "odd\\x1b[2J\\nname.geojson: nothing written: no feature needed a repair\n",
        );
      },
    );
  });

  describe("--write", () => {
    const messy = '{"type":"Point","coordinates":[1.123456789,2]}';

    it("repairs the file itself, writes no copy and reports on the result", async () => {
      writeFileSync(path.join(dir, "inplace.geojson"), messy);
      const result = await run(["--write", "inplace.geojson"]);
      expect(readFileSync(path.join(dir, "inplace.geojson"), "utf8")).toContain(
        "1.1234568",
      );
      expect(readdirSync(dir)).not.toContain("inplace.fixed.geojson");
      expect(result.err).toContain("inplace.geojson: wrote inplace.geojson");
      expect(result.out).toContain("0 errors, 0 warnings");
    });

    it("treats a name ending .fixed.geojson as an ordinary input", async () => {
      writeFileSync(path.join(dir, "named.fixed.geojson"), messy);
      const result = await run(["--write", "named.fixed.geojson"]);
      expect(result.err).not.toContain("already a fixed copy");
      expect(readdirSync(dir)).not.toContain("named.fixed.fixed.geojson");
      expect(
        readFileSync(path.join(dir, "named.fixed.geojson"), "utf8"),
      ).toContain("1.1234568");
    });

    it("writes a file once when it is named twice", async () => {
      writeFileSync(path.join(dir, "twice-named.geojson"), messy);
      const result = await run([
        "--write",
        "twice-named.geojson",
        "./twice-named.geojson",
      ]);
      expect(result.err.match(/wrote/g)).toHaveLength(1);
    });

    it("works with --fix, and repairs several files", async () => {
      writeFileSync(path.join(dir, "j1.geojson"), messy);
      writeFileSync(path.join(dir, "j2.geojson"), messy);
      const result = await run([
        "--fix",
        "--write",
        "--jobs",
        "1",
        "j1.geojson",
        "j2.geojson",
      ]);
      for (const name of ["j1", "j2"]) {
        expect(
          readFileSync(path.join(dir, `${name}.geojson`), "utf8"),
        ).toContain("1.1234568");
      }
      expect(result.err.match(/wrote/g)).toHaveLength(2);
    });

    describe.skipIf(process.platform === "win32")("a symbolic link", () => {
      /** A folder holding a link to a messy file outside it, and the file. */
      const linkedTree = (name: string) => {
        const tree = path.join(dir, name);
        const target = path.join(dir, `${name}-target.geojson`);
        mkdirSync(tree);
        writeFileSync(target, messy);
        symlinkSync(target, path.join(tree, "link.geojson"));
        return { tree, target };
      };

      it("found through a directory is linted but not written, with a note", async () => {
        const { tree, target } = linkedTree("found-link");
        const result = await run(["--write", "found-link"]);
        expect(readFileSync(target, "utf8")).toBe(messy);
        const shown = path.join("found-link", "link.geojson");
        expect(result.err).toBe(
          `${shown}: nothing written: it is a symbolic link found through a directory or a glob; name it on the command line to write through it.\n`,
        );
        expect(result.out).toContain(`${shown}:`);
        expect(result.out).toContain("precision");
        expect(
          lstatSync(path.join(tree, "link.geojson")).isSymbolicLink(),
        ).toBe(true);
      });

      it("found through a glob is not written", async () => {
        const { target } = linkedTree("globbed-link");
        const result = await run(["--write", "globbed-link/*.geojson"]);
        expect(readFileSync(target, "utf8")).toBe(messy);
        expect(result.err).toContain("nothing written: it is a symbolic link");
      });

      it("named on the command line is written through", async () => {
        const { target } = linkedTree("named-link");
        const result = await run([
          "--write",
          "named-link",
          path.join("named-link", "link.geojson"),
        ]);
        expect(readFileSync(target, "utf8")).toContain("1.1234568");
        expect(result.err).toContain("wrote");
      });
    });

    it("refuses standard input", async () => {
      const result = await run(["--write", "-"]);
      expect(result.code).toBe(3);
      expect(result.err).toContain("cannot be used with standard input");
    });
  });

  describe("--fix", () => {
    it("writes <name>.fixed.geojson, never changes the original, and reports what is left", async () => {
      const original = collection({
        type: "Feature",
        properties: {},
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [0, 0],
              [0, 1],
              [1, 1],
              [1, 0],
            ],
          ],
        },
      });
      writeFileSync(path.join(dir, "fixme.geojson"), original);
      const result = await run(["--fix", "fixme.geojson"]);
      expect(readFileSync(path.join(dir, "fixme.geojson"), "utf8")).toBe(
        original,
      );
      const fixed = JSON.parse(
        readFileSync(path.join(dir, "fixme.fixed.geojson"), "utf8"),
      );
      expect(fixed.features[0].geometry.coordinates[0]).toHaveLength(5);
      expect(result.err).toContain("wrote");
      expect(result.err).toContain("1 of 1 features changed");
      expect(result.code).toBe(0);
      expect(result.out).toContain("fixme.fixed.geojson");
    });

    describe("inputs that collide", () => {
      const pointJson = '{"type":"Point","coordinates":[1.123456789,2]}';

      it("refuses two inputs that would write the same copy, naming both, and writes nothing", async () => {
        mkdirSync(path.join(dir, "collide"));
        writeFileSync(path.join(dir, "collide", "x.geojson"), pointJson);
        writeFileSync(path.join(dir, "collide", "x.json"), pointJson);
        const result = await run([
          "--fix",
          path.join("collide", "x.geojson"),
          path.join("collide", "x.json"),
        ]);
        expect(result.code).toBe(3);
        expect(result.err).toContain(path.join("collide", "x.geojson"));
        expect(result.err).toContain(path.join("collide", "x.json"));
        expect(result.err).toContain("x.fixed.geojson");
        expect(() =>
          readFileSync(path.join(dir, "collide", "x.fixed.geojson")),
        ).toThrow();
      });

      it("skips an input that is a fixed copy already, with a note, and does not write .fixed.fixed.geojson", async () => {
        mkdirSync(path.join(dir, "twice"));
        writeFileSync(path.join(dir, "twice", "p.geojson"), pointJson);
        const first = await run(["--fix", "twice/*.geojson"]);
        expect(first.code).toBe(0);
        expect(first.err).not.toContain("skipping");
        const second = await run(["--fix", "twice/*.geojson"]);
        expect(second.code).toBe(0);
        expect(second.err).toContain(
          `skipping ${path.join("twice", "p.fixed.geojson")}: it is already a fixed copy.`,
        );
        expect(readdirSync(path.join(dir, "twice")).sort()).toEqual([
          "p.fixed.geojson",
          "p.geojson",
        ]);
      });

      it("lints no file when every input is a fixed copy", async () => {
        const result = await run(["--fix", "twice/p.fixed.geojson"]);
        expect(result.code).toBe(0);
        expect(result.out).toContain("in 0 files.");
      });

      it("does not tell two inputs in different folders apart by name alone", async () => {
        mkdirSync(path.join(dir, "left"));
        mkdirSync(path.join(dir, "right"));
        writeFileSync(path.join(dir, "left", "same.geojson"), pointJson);
        writeFileSync(path.join(dir, "right", "same.geojson"), pointJson);
        const result = await run([
          "--fix",
          "--jobs",
          "1",
          path.join("left", "same.geojson"),
          path.join("right", "same.geojson"),
        ]);
        expect(result.code, result.err + result.out).toBe(0);
        expect(readdirSync(path.join(dir, "left"))).toContain(
          "same.fixed.geojson",
        );
        expect(readdirSync(path.join(dir, "right"))).toContain(
          "same.fixed.geojson",
        );
      });
    });

    it("writes no copy, and says so, when nothing needed a repair", async () => {
      writeFileSync(
        path.join(dir, "tidy.geojson"),
        '{"type":"Point","coordinates":[1,2]}',
      );
      const result = await run(["--fix", "tidy.geojson"]);
      expect(result.code).toBe(0);
      expect(result.err).toContain(
        "tidy.geojson: nothing written: no feature needed a repair",
      );
      expect(readdirSync(dir)).not.toContain("tidy.fixed.geojson");
    });

    it("says nothing was written for invalid input, leaves no partial file, and still exits 3", async () => {
      const result = await run(["--fix", "broken.geojson"]);
      expect(result.code).toBe(3);
      expect(result.err).toContain("nothing written");
      expect(() =>
        readFileSync(path.join(dir, "broken.fixed.geojson")),
      ).toThrow();
      expect(
        readdirSync(dir).filter((name) => name.startsWith(".geolint-fix-")),
      ).toEqual([]);
    });
  });
});
