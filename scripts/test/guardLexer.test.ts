// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
// @ts-expect-error The scripts are dependency-free JavaScript with JSDoc types.
import { lex } from "../agents/guardAllowlist.mjs";

const AGENTS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../agents",
);

/** Fixed, so a failure names an input that reproduces. */
const SEED = 147;

/** Commands tried per run: enough for every mutant below to be found. */
const RUNS = 4000;

/** Pieces in one generated command. */
const MAX_PIECES = 8;

/** Characters in one generated bare run or quoted text. */
const MAX_PIECE_LENGTH = 3;

/**
 * Every printable ASCII character a POSIX shell or zsh reads as syntax outside
 * quotes: separators, redirections, expansions, globs, comments, history and
 * quotes. Written as a deny list, independently of the lexer's allow list.
 */
const SHELL_SPECIAL = [..."!\"#$&'()*;<>?[\\]^`{|}~"];

/** What double quotes still expand, or end on. */
const SPECIAL_IN_DOUBLE = new Set(["$", "`", "\\", "!", '"']);

/** Characters outside printable ASCII that a shell may read as a separator or that look like a quote. */
const UNPRINTABLE = ["\t", "\n", "\r", " ", "’", "é"];

/** Plain characters, for the parts of a command that are meant to be words. */
const PLAIN = ["a", "Z", "0", "-", ".", "/", "=", ":", "@"];

const ANY = [...SHELL_SPECIAL, ...UNPRINTABLE, ...PLAIN, " "];

function isPrintable(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return code >= 0x20 && code <= 0x7e;
}

/** Quoted text starting at `start`, or where it goes wrong. */
function quotedEnd(command: string, start: number): number | undefined {
  const quote = command[start] ?? "";
  const close = command.indexOf(quote, start + 1);
  const body = [...command.slice(start + 1, close)];
  const plain =
    close !== -1 &&
    body.length > 0 &&
    body.every(
      (char) =>
        isPrintable(char) && !(quote === '"' && SPECIAL_IN_DOUBLE.has(char)),
    ) &&
    // zsh can read 'a''b' as one string with a quote in it.
    !(quote === "'" && command[close + 1] === "'");
  return plain ? close + 1 : undefined;
}

/**
 * The property the lexer must keep: no shell syntax outside quotes, except a
 * `&&` that stands alone, only plain printable text inside them, and no word
 * that starts with `=` (zsh's `=name` expansion).
 */
function isPlainForShell(command: string): boolean {
  let index = 0;
  let wordStart = true;
  while (index < command.length) {
    const char = command[index] ?? "";
    const standaloneAnd =
      wordStart &&
      command.startsWith("&&", index) &&
      (command[index + 2] ?? " ") === " ";
    if (char === " " || standaloneAnd) {
      index += char === " " ? 1 : 2;
      wordStart = true;
      continue;
    }
    if (wordStart && char === "=") {
      return false;
    }
    wordStart = false;
    if (char === "'" || char === '"') {
      const end = quotedEnd(command, index);
      if (end === undefined) {
        return false;
      }
      index = end;
    } else if (isPrintable(char) && !SHELL_SPECIAL.includes(char)) {
      index += 1;
    } else {
      return false;
    }
  }
  return true;
}

function text(units: string[], minLength: number) {
  return fc.string({
    unit: fc.constantFrom(...units),
    minLength,
    maxLength: MAX_PIECE_LENGTH,
  });
}

/**
 * Commands built from pieces that are usually plain (bare words, quoted text,
 * spaces, `&&`), with raw metacharacters mixed in, so that many are accepted
 * and the accepted ones carry metacharacters inside quotes.
 */
const commands = fc
  .array(
    fc.oneof(
      text(PLAIN, 1),
      fc.constantFrom(...ANY),
      text(ANY, 0).map((body) => `'${body}'`),
      text(ANY, 0).map((body) => `"${body}"`),
      fc.constant(" "),
      fc.constant("&&"),
    ),
    { minLength: 1, maxLength: MAX_PIECES },
  )
  .map((pieces) => pieces.join(""));

type Lex = (command: string) => { lexemes: unknown[] } | { reason: string };

/** A command the lexer accepts that is not plain for a shell, if the run finds one. */
async function findLoophole(
  lexer: Lex,
  accepted: string[] = [],
): Promise<string | undefined> {
  let loophole: string | undefined;
  try {
    await fc.assert(
      fc.property(commands, (command) => {
        if ("reason" in lexer(command)) {
          return true;
        }
        accepted.push(command);
        if (isPlainForShell(command)) {
          return true;
        }
        loophole = command;
        return false;
      }),
      { seed: SEED, numRuns: RUNS, endOnFailure: true },
    );
  } catch (error) {
    // A run that failed for any other reason is not an answer.
    if (loophole === undefined) {
      throw error;
    }
  }
  return loophole;
}

describe("the strict reading, on generated commands", () => {
  it("accepts a command only when every metacharacter is inside plain quoted text", async () => {
    const accepted: string[] = [];
    expect(await findLoophole(lex, accepted), `seed ${SEED}`).toBeUndefined();
    // Not vacuous: many commands are accepted, and between them they quote every metacharacter.
    expect(accepted.length).toBeGreaterThan(RUNS / 10);
    const quoted = SHELL_SPECIAL.filter(
      (char) => !accepted.some((command) => command.includes(char)),
    );
    expect(quoted).toEqual([]);
  });
});

/** The lexer's source, and a change to it that loosens the strict reading. */
const SOURCE_FILE = path.join(AGENTS, "guardAllowlist.mjs");
const BARE = "const BARE = /^[A-Za-z0-9_./:@%+,=-]$/;";
const NOT_IN_DOUBLE = `const NOT_IN_DOUBLE = new Set(['"', "$", "\`", "\\\\", "!"]);`;

const MUTANTS: [string, string, string][] = [
  // A quote added to BARE changes nothing: quotes are read before bare characters.
  ...SHELL_SPECIAL.filter((char) => char !== "'" && char !== '"').map(
    (char): [string, string, string] => [
      `a bare ${char}`,
      BARE,
      BARE.replace("=-]", `=\\${char}-]`),
    ],
  ),
  ...['"$"', '"`"', '"\\\\"', '"!"'].map((item): [string, string, string] => [
    `${item} inside double quotes`,
    NOT_IN_DOUBLE,
    NOT_IN_DOUBLE.replace(`, ${item}`, ""),
  ]),
  [
    "any character inside single quotes",
    "const IN_SINGLE = /^[\\x20-\\x7e]$/;",
    "const IN_SINGLE = /^[\\s\\S]$/;",
  ],
  [
    "any character inside double quotes",
    "const IN_DOUBLE = /^[\\x20-\\x7e]$/;",
    "const IN_DOUBLE = /^[\\s\\S]$/;",
  ],
  ["empty quotes", 'if (value === "") {', "if (false) {"],
  [
    "single-quoted strings side by side",
    `if (quote === "'" && text[close + 1] === "'") {`,
    "if (false) {",
  ],
  [
    "a word that starts with =",
    'if (command[start] === "=") {',
    "if (false) {",
  ],
  ["&& joined to the next word", '(command[index + 2] ?? " ") === " "', "true"],
];

describe("the generated commands catch a loosened lexer", () => {
  const source = readFileSync(SOURCE_FILE, "utf8");
  const paths = pathToFileURL(path.join(AGENTS, "guardPaths.mjs")).href;

  it.each(MUTANTS)("finds a loophole with %s", async (_name, from, to) => {
    expect(source, "the line to mutate has moved").toContain(from);
    const folder = mkdtempSync(path.join(tmpdir(), "guard-mutant-"));
    try {
      const file = path.join(folder, "guardAllowlist.mjs");
      writeFileSync(
        file,
        source.replace(from, to).replace('"./guardPaths.mjs"', `"${paths}"`),
      );
      const mutant = await import(pathToFileURL(file).href);
      expect(await findLoophole(mutant.lex)).toBeDefined();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
