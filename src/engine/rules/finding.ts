// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import type { Finding, Rule } from "../types.js";

/** The parts of a rule a finding takes its defaults from. */
export type RuleFacts = Pick<
  Rule,
  "id" | "severity" | "confidence" | "fixable"
>;

/** What a finding says for itself; every other member comes from the rule unless given here. */
export type FindingParts = Pick<Finding, "path" | "message"> &
  Partial<Pick<Finding, "severity" | "confidence" | "fixable" | "data">>;

/**
 * Builds a finding of `rule`: the rule id, severity, confidence and fixability
 * are the rule's own unless `parts` gives another, so a rule states only what
 * differs. The `data` member is left out when there is none.
 */
export function makeFinding(rule: RuleFacts, parts: FindingParts): Finding {
  return {
    ruleId: rule.id,
    severity: parts.severity ?? rule.severity,
    confidence: parts.confidence ?? rule.confidence,
    path: parts.path,
    message: parts.message,
    fixable: parts.fixable ?? rule.fixable,
    ...(parts.data === undefined ? {} : { data: parts.data }),
  };
}
