// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

/** The error codes that mean this one file cannot be read, as opposed to a problem with the run (too many open files, say). */
const UNREADABLE_FILE_CODES: ReadonlySet<string> = new Set([
  "ENOENT",
  "EISDIR",
  "EACCES",
  "EPERM",
  "ENOTDIR",
  "ELOOP",
  "ENAMETOOLONG",
]);

/** The error codes that mean a file cannot be replaced where it is: no permission, a read-only disk, or a file in use. */
const REPLACE_FAILURE_CODES: ReadonlySet<string> = new Set([
  "EACCES",
  "EPERM",
  "EROFS",
  "EBUSY",
]);

function hasCodeIn(
  error: unknown,
  codes: ReadonlySet<string>,
): error is NodeJS.ErrnoException {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return error instanceof Error && typeof code === "string" && codes.has(code);
}

/**
 * Whether an error says the file itself cannot be read: it is missing, is a
 * directory, is not allowed, or has a name the system rejects. Any other
 * system error (running out of open files, a full disk) is about the run and
 * is not blamed on the file.
 */
export function isFileSystemError(
  error: unknown,
): error is NodeJS.ErrnoException {
  return hasCodeIn(error, UNREADABLE_FILE_CODES);
}

/** Whether an error says a file cannot be written or replaced where it is (see `REPLACE_FAILURE_CODES`). */
export function isReplaceFailure(
  error: unknown,
): error is NodeJS.ErrnoException {
  return hasCodeIn(error, REPLACE_FAILURE_CODES);
}
