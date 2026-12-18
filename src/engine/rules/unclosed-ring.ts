// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { type Position, samePosition } from "../geometry/predicates.js";
import { leafGeometries, ringsOf } from "../geometry/walk.js";
import type { Rule } from "../types.js";
import { MIN_RING_POSITIONS } from "./constants.js";
import { makeFinding } from "./finding.js";
import { FindingCap } from "./findingCap.js";
import { fixLeaves, identicalPositions, mapRuns } from "./fixSupport.js";

/** Fewer positions than this is not a ring at all, and is for the `structure` rule. */
const MIN_CHECKED_POSITIONS = 3;

function isOpen(positions: readonly Position[]): boolean {
  if (positions.length < MIN_CHECKED_POSITIONS) {
    return false;
  }
  const first = positions[0] as Position;
  const last = positions[positions.length - 1] as Position;
  return !identicalPositions(first, last);
}

/**
 * The ring with its closing position set to a copy of the first position. A
 * last position that already sits at the first one's longitude and latitude
 * (and differs only in altitude or in length) is replaced rather than followed
 * by a second copy, so the ring does not gain a zero-length segment.
 */
function closed(positions: readonly Position[]): readonly Position[] {
  const first = positions[0] as Position;
  const last = positions[positions.length - 1] as Position;
  const body = samePosition(first, last) ? positions.slice(0, -1) : positions;
  return [...body, [...first]];
}

/**
 * Whether closing the ring gives a ring. A three-position ring whose last
 * position differs from the first only in altitude would close to three
 * positions, which is still not a ring (`structure` reports it).
 */
function isClosable(positions: readonly Position[]): boolean {
  return closed(positions).length >= MIN_RING_POSITIONS;
}

/**
 * A polygon ring whose last position is not identical to its first. RFC 7946
 * requires a closed ring, and parsers differ in what they do with an open one.
 * At most twenty rings of a feature are reported and the rest are counted, but
 * the fix closes every one.
 */
export const unclosedRingRule: Rule = {
  id: "unclosed-ring",
  severity: "error",
  confidence: "high",
  summary: "A polygon ring must end at the position where it starts.",
  fixable: true,
  fixOrder: 1,
  needsRegion: false,
  check(feature) {
    const found = new FindingCap(unclosedRingRule, feature);
    for (const leaf of leafGeometries(feature)) {
      for (const ring of ringsOf(leaf)) {
        if (isOpen(ring.positions)) {
          found.add("error", () =>
            makeFinding(unclosedRingRule, {
              path: ring.pointer,
              fixable: isClosable(ring.positions),
              message:
                "The ring is not closed: its last position is not the same as its first.",
            }),
          );
        }
      }
    }
    return found.result();
  },
  fix(feature) {
    return fixLeaves(feature, (leaf) =>
      mapRuns(leaf, (run, info) =>
        info.kind === "ring" && isOpen(run) && isClosable(run)
          ? closed(run)
          : run,
      ),
    );
  },
};
