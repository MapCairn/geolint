// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

/**
 * Whether the report should be coloured when no `--color` or `--no-color` was
 * given: `NO_COLOR` (set to anything but empty) turns it off, `FORCE_COLOR`
 * turns it on unless it is `0` or `false`, and otherwise a terminal gets colour
 * and a pipe or file does not.
 */
export function colorEnabled(
  env: Readonly<Record<string, string | undefined>>,
  isTerminal: boolean,
): boolean {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") {
    return false;
  }
  if (env.FORCE_COLOR !== undefined) {
    return env.FORCE_COLOR !== "0" && env.FORCE_COLOR !== "false";
  }
  return isTerminal;
}
