// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

/** The outcome of parsing one piece of input: the value, or what went wrong. */
export type Parsed =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly message: string };

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * Decodes and parses one piece of input. It never throws; a failure says what
 * failed, naming the piece with `label` (`the root value`, `line 3`).
 */
export function parseSlice(bytes: Uint8Array, label: string): Parsed {
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    return { ok: false, message: `Invalid UTF-8 in ${label}.` };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    const message =
      error instanceof RangeError
        ? `The nesting in ${label} is too deep to read.`
        : `Invalid JSON in ${label}.`;
    return { ok: false, message };
  }
}
