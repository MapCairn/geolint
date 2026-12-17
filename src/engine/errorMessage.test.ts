// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import { errorMessage } from "./errorMessage.js";

describe("errorMessage", () => {
  it("gives the message of an error, without its name", () => {
    expect(errorMessage(new TypeError("no good"))).toBe("no good");
  });

  it("gives any other thrown value as text", () => {
    expect(errorMessage("plain text")).toBe("plain text");
    expect(errorMessage(42)).toBe("42");
    expect(errorMessage(undefined)).toBe("undefined");
  });
});
