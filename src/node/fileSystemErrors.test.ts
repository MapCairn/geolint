// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import { isFileSystemError } from "./fileSystemErrors.js";

describe("isFileSystemError", () => {
  const withCode = (code: string) => Object.assign(new Error(code), { code });

  it("is true for the errors that mean the file cannot be read", () => {
    for (const code of [
      "ENOENT",
      "EISDIR",
      "EACCES",
      "EPERM",
      "ENOTDIR",
      "ELOOP",
      "ENAMETOOLONG",
    ]) {
      expect(isFileSystemError(withCode(code)), code).toBe(true);
    }
  });

  it("is false for an error about the run, such as too many open files, and for anything else", () => {
    expect(isFileSystemError(withCode("EMFILE"))).toBe(false);
    expect(isFileSystemError(withCode("ENFILE"))).toBe(false);
    expect(isFileSystemError(withCode("ENOSPC"))).toBe(false);
    expect(isFileSystemError(new Error("no code"))).toBe(false);
    expect(isFileSystemError({ code: "ENOENT" })).toBe(false);
    expect(isFileSystemError(undefined)).toBe(false);
  });
});
