// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import type { Rule } from "../types.js";
import { antimeridianRule } from "./antimeridian.js";
import { coordinateOrderRule } from "./coordinate-order.js";
import { deprecatedCrsMemberRule } from "./deprecated-crs-member.js";
import { duplicateVerticesRule } from "./duplicate-vertices.js";
import { emptyGeometryRule } from "./empty-geometry.js";
import { nullIslandRule } from "./null-island.js";
import { precisionRule } from "./precision.js";
import { projectedCoordsRule } from "./projected-coords.js";
import { regionMismatchRule } from "./region-mismatch.js";
import { selfIntersectionRule } from "./self-intersection.js";
import { structureRule } from "./structure.js";
import { unclosedRingRule } from "./unclosed-ring.js";
import { windingOrderRule } from "./winding-order.js";

/**
 * Every rule, in the order `--rules` lists them and the order they run in. To
 * add a rule, write it in its own file and add it here; nothing else changes.
 */
export const rules: readonly Rule[] = [
  structureRule,
  windingOrderRule,
  unclosedRingRule,
  selfIntersectionRule,
  duplicateVerticesRule,
  coordinateOrderRule,
  projectedCoordsRule,
  deprecatedCrsMemberRule,
  precisionRule,
  antimeridianRule,
  emptyGeometryRule,
  nullIslandRule,
  regionMismatchRule,
];

/**
 * The ids of the rules that have a fix, in the order `--fix` applies them,
 * read from each rule's `fixOrder`.
 *
 * @deprecated Each rule declares where its fix runs (`Rule.fixOrder`); read
 * that instead. Kept so code written against 1.2.0 still works; it will be
 * removed in the next major version.
 */
export const FIX_ORDER: readonly string[] = rules
  .flatMap((rule) =>
    rule.fixOrder === undefined ? [] : [{ id: rule.id, order: rule.fixOrder }],
  )
  .sort((a, b) => a.order - b.order)
  .map((entry) => entry.id);
