// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import { colorEnabled } from "./color.js";

describe("colorEnabled", () => {
  it("is on for a terminal and off for a pipe", () => {
    expect(colorEnabled({}, true)).toBe(true);
    expect(colorEnabled({}, false)).toBe(false);
  });

  it("is off when NO_COLOR is set to anything, even on a terminal", () => {
    expect(colorEnabled({ NO_COLOR: "1" }, true)).toBe(false);
  });

  it("ignores an empty NO_COLOR", () => {
    expect(colorEnabled({ NO_COLOR: "" }, true)).toBe(true);
  });

  it("is on when FORCE_COLOR asks for it, even for a pipe", () => {
    expect(colorEnabled({ FORCE_COLOR: "1" }, false)).toBe(true);
    expect(colorEnabled({ FORCE_COLOR: "" }, false)).toBe(true);
  });

  it("is off when FORCE_COLOR is 0 or false", () => {
    expect(colorEnabled({ FORCE_COLOR: "0" }, true)).toBe(false);
    expect(colorEnabled({ FORCE_COLOR: "false" }, true)).toBe(false);
  });

  it("lets NO_COLOR win over FORCE_COLOR", () => {
    expect(colorEnabled({ NO_COLOR: "1", FORCE_COLOR: "1" }, true)).toBe(false);
  });
});
