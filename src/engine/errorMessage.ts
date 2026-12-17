// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

/** What to tell a person about a thrown value: an error's message, or any other value as text. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
