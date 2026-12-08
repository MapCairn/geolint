# 0004: Give findings a line and column

Status: done. Tracking issue: [#96](https://github.com/MapCairn/geolint/issues/96).

## Goal

A finding says which line and column of the file it is at, as well as its JSON pointer. An editor or a terminal can jump to it, a SARIF result has a real region, and a GitHub annotation lands on the line. Linting stays streaming: a file with no findings is read once, as today.

## Ground rules

- `src/engine` stays free of Node built-ins. The scanner takes an async iterable of bytes; reading the file twice is the Node helper's job.
- The linter's memory follows the largest feature, not the file. The scanner holds a small trie of the pointers to find, one entry for each finding, and nothing of the document.
- The JSON report keeps `"version": 1`: `line` and `column` are added members of a finding, absent when unknown.
- A rule does not change. It still reports a pointer; the position is added after linting.

## Design

### The scanner

`locatePointers(chunks, pointers)` in `src/engine/locate.ts` returns a `Map` from each pointer to `{ line, column }` (both from 1). It walks the bytes once with a small state machine (strings and their escapes, numbers and literals, objects and arrays), counting lines and columns as it goes: a line ends at `\n` (so `\r\n` counts once), a column counts Unicode code points since the last line end (a byte that is a UTF-8 continuation does not count), and a leading byte order mark counts for nothing.

The pointers become a trie of segments, with `~1` and `~0` undone. The scanner steps through the trie as it enters each object member and array element, and writes the position of the first byte of a value on the trie node when it enters the value. A subtree the trie does not reach is skipped without building a pointer or reading its keys, so the cost for a coordinate array is one counter, not a string. A key is read (and `JSON.parse`d, for its escapes) only where the trie has children to match it against.

A position is the first byte of the value the pointer names. A pointer to a member that does not exist (a missing `geometry`, the document root for a root-level finding) resolves to the nearest ancestor that does. When a name appears twice in an object, the first one is used: the scanner stops as soon as every pointer has a position, and the first is the answer that does not depend on where the chunks of the input end. The scanner stops reading as soon as every pointer has a position.

It does not validate: given invalid JSON it finds what it can and ends at the end of the input.

### Using it

`lintFile` in `src/node` lints the file as now. When the report has findings, it reads the same file again (the fixed copy under `--fix`, so the position is in the file the report names), runs the scanner on the set of the findings' pointers, and returns findings with `line` and `column` set. `Finding` gains two optional members. Standard input is read once and cannot be read twice, so its findings have no position; buffering it would give up the memory bound.

- **Text:** `file:line:column: severity rule (confidence) /pointer message`, the layout editors and `grep -n` expect, when the position is known; the old layout (`file: severity ...`) otherwise.
- **JSON:** `line` and `column` in each finding that has them.
- **SARIF:** `region.startLine` and `startColumn` from the finding; line 1 only when there is none.
- **GitHub:** `line=` and `col=` properties.

The position of an input error (a syntax error, reported as a byte offset) is not changed.

### Rejected

- Recording offsets while linting. The splitter would have to track the offset of every value, and rules report pointers inside a feature they were handed, so a pointer still has to be resolved.
- Buffering standard input to read it twice. It breaks the memory bound for the one input that cannot be re-read.
- A column in UTF-16 units or bytes. Code points match what editors and GitHub show for ordinary text, without a table of line starts.

## Tests

- The scanner: a pointer to an object, array, string, number and literal; nested containers; a key with `/`, `~` and an escape; a repeated key; a missing member (the ancestor); the root; CRLF; a byte order mark; non-ASCII text before the value on the line; the same positions for any split of the input into chunks (a property test); stopping early; invalid JSON.
- `lintFile`: findings have the right line and column, under `--fix` they are in the fixed copy, a clean file is read once (a counting reader), and standard input gets none.
- Each format: the text layout with and without a position, the JSON members, SARIF regions, GitHub properties.

## Order of work

1. The scanner and its tests (`src/engine/locate.ts`).
2. `Finding`, `lintFile` and the formats (`src/engine/types.ts`, `report.ts`, `reportText.ts`, `github.ts`, `sarif.ts`, `src/node/lintFile.ts`).
3. README, with the measured cost of the second pass.

## Documents to update

`README.md`: the finding example, "The pointer, not a line number", the SARIF paragraph, the GitHub format, the limitation "No line numbers". `ATTRIBUTIONS.md` and `NOTICE` do not change.

## Risks

- A second read doubles the I/O for a file with findings. It is measured and stated in the README; a file with none is unchanged.
- A large number of findings makes a large trie. It is one node for each distinct pointer prefix, about the size of the findings themselves.
- The text layout changes for every located finding. The package is days old and the layout is not part of the semver promise (the JSON report is).

## Decided and open

Decided on 2026-12-08, at the request of the person asking for the work: the second pass, code-point columns, no position for standard input.

Open: none.
