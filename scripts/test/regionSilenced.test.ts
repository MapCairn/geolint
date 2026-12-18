// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import {
  formatSilenced,
  silencedShares,
  // @ts-expect-error The scripts are dependency-free JavaScript with JSDoc types.
} from "../regionSilenced.mjs";

/** Two side by side squares, A on 0..10 and B on 10..20, 10 degrees tall. */
function outlines(reachOfA: number) {
  const boxes: Record<string, number[]> = {
    A: [0, 0, 10, 10],
    B: [10, 0, 20, 10],
  };
  return {
    codes: ["A", "B"],
    bounds: (code: string) => boxes[code],
    locate: (x: number, y: number) => {
      if (y < 0 || y > 10) {
        return undefined;
      }
      if (x >= 0 && x < 10) {
        return "A";
      }
      return x >= 10 && x <= 20 ? "B" : undefined;
    },
    contains: (code: string, x: number, y: number) =>
      y >= 0 &&
      y <= 10 &&
      (code === "A" ? x >= 0 && x <= 10 + reachOfA : x >= 10 && x <= 20),
  };
}

describe("silencedShares", () => {
  it("finds nothing when the outlines are the same", () => {
    expect(silencedShares(outlines(0), outlines(0), 1)).toEqual([]);
  });

  it("gives the share of a country's cells that a neighbour's region newly reaches", () => {
    // B has 11 by 11 cells at a step of 1; A's region now covers x = 11 and 12.
    const [pair, ...others] = silencedShares(outlines(0), outlines(2), 1);
    expect(others).toEqual([]);
    expect(pair).toMatchObject({ country: "B", region: "A" });
    expect(pair.share).toBeCloseTo(22 / 121, 10);
  });

  it("ignores cells the region already covered", () => {
    expect(silencedShares(outlines(2), outlines(2), 1)).toEqual([]);
  });
});

describe("formatSilenced", () => {
  it("says so when no pair reaches the threshold", () => {
    expect(formatSilenced([], 0.05)).toMatch(/^No country has 5 per cent/);
  });

  it("lists the pairs at or above the threshold, as per cent", () => {
    const table = formatSilenced(
      [
        { country: "B", region: "A", share: 0.25 },
        { country: "C", region: "A", share: 0.01 },
      ],
      0.05,
    );
    expect(table).toContain("| B | A | 25.0 |");
    expect(table).not.toContain("| C |");
  });
});
