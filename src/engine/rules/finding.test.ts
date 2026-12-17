// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import type { Rule } from "../types.js";
import { makeFinding } from "./finding.js";

const RULE: Pick<Rule, "id" | "severity" | "confidence" | "fixable"> = {
  id: "sample-rule",
  severity: "warning",
  confidence: "medium",
  fixable: true,
};

describe("makeFinding", () => {
  it("fills the rule id, severity, confidence and fixability from the rule", () => {
    expect(makeFinding(RULE, { path: "/a", message: "Text." })).toEqual({
      ruleId: "sample-rule",
      severity: "warning",
      confidence: "medium",
      path: "/a",
      message: "Text.",
      fixable: true,
    });
  });

  it("lets the finding override each default and carry data", () => {
    expect(
      makeFinding(RULE, {
        path: "",
        message: "Text.",
        severity: "info",
        confidence: "low",
        fixable: false,
        data: { count: 2 },
      }),
    ).toEqual({
      ruleId: "sample-rule",
      severity: "info",
      confidence: "low",
      path: "",
      message: "Text.",
      fixable: false,
      data: { count: 2 },
    });
  });

  it("leaves the data member out when there is none", () => {
    const finding = makeFinding(RULE, { path: "", message: "Text." });
    expect("data" in finding).toBe(false);
  });
});
