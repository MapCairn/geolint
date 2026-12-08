// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { type CliIo, main } from "../cli/main.js";

/** A worker script that does not exist: tests that lint several files use `--jobs 1`. */
const NO_WORKER = new URL("../cli/no-worker.mjs", import.meta.url);

/** What a run of the command wrote and returned. */
export interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/**
 * Runs the command in `cwd` with fake streams and returns what it wrote. For
 * tests: `io` replaces members of the fake surroundings (colour, say).
 */
export async function runCli(
  args: readonly string[],
  cwd: string,
  stdin = "",
  io: Partial<CliIo> = {},
): Promise<Run> {
  let out = "";
  let err = "";
  const code = await main(args, {
    stdout: {
      write: (text) => {
        out += text;
      },
    },
    stderr: {
      write: (text) => {
        err += text;
      },
    },
    stdin: () =>
      (async function* () {
        yield new TextEncoder().encode(stdin);
      })(),
    cwd,
    workerUrl: NO_WORKER,
    ...io,
  });
  return { code, out, err };
}
