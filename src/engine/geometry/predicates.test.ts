// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import {
  orientation,
  type Position,
  ringOrientation,
  xOf,
  yOf,
} from "./predicates.js";

/** Multiplying by a power of two is exact, so it moves a triangle without changing its shape. */
const POWER_OF_TWO_SCALE = 2 ** 600;

function scaled(
  triangle: readonly [Position, Position, Position],
  factor: number,
): readonly [Position, Position, Position] {
  const [a, b, c] = triangle.map((point) =>
    point.map((value) => value * factor),
  );
  return [a as Position, b as Position, c as Position];
}

describe("orientation", () => {
  it("turns counter-clockwise, clockwise and collinear as documented", () => {
    expect(orientation([0, 0], [1, 0], [0, 1])).toBe(1);
    expect(orientation([0, 0], [0, 1], [1, 0])).toBe(-1);
    expect(orientation([0, 0], [1, 1], [2, 2])).toBe(0);
  });

  describe("inside the range of about 1e-150 to 1e150", () => {
    it.each([1e-150, 1e150])(
      "gives the exact sign for a triangle of size %s",
      (size) => {
        expect(orientation([0, 0], [size, 0], [0, size])).toBe(1);
        expect(orientation([0, 0], [0, size], [size, 0])).toBe(-1);
      },
    );
  });

  describe("outside the range of about 1e-150 to 1e150", () => {
    it("returns 0 for a clearly non-collinear triangle below about 1e-162", () => {
      const triangle: readonly [Position, Position, Position] = [
        [0, 0],
        [1e-165, 0],
        [0, 1e-165],
      ];

      expect(orientation(...scaled(triangle, POWER_OF_TWO_SCALE))).toBe(1);
      expect(orientation(...triangle)).toBe(0);
    });

    it("returns 0 for a non-collinear triangle above about 1e154", () => {
      const triangle: readonly [Position, Position, Position] = [
        [0, 0],
        [3e154, 1e154],
        [1e154, 3e154],
      ];

      expect(orientation(...scaled(triangle, 2 ** -600))).toBe(1);
      expect(orientation(...triangle)).toBe(0);
    });
  });
});

describe("xOf and yOf", () => {
  it("read the longitude and latitude, and give 0 for what a position lacks", () => {
    expect([xOf([18.4, -33.9, 5]), yOf([18.4, -33.9, 5])]).toEqual([
      18.4, -33.9,
    ]);
    expect([xOf([]), yOf([])]).toEqual([0, 0]);
    expect([xOf([7]), yOf([7])]).toEqual([7, 0]);
  });
});

describe("ringOrientation", () => {
  it("is 1 for a counter-clockwise ring and -1 for a clockwise one", () => {
    const ring: Position[] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0, 0],
    ];

    expect(ringOrientation(ring)).toBe(1);
    expect(ringOrientation([...ring].reverse())).toBe(-1);
  });

  it("is 0 for a ring with fewer than three vertices", () => {
    expect(ringOrientation([])).toBe(0);
    expect(
      ringOrientation([
        [0, 0],
        [1, 1],
        [0, 0],
      ]),
    ).toBe(0);
  });

  it("is 0 for a ring whose vertices are all the same point", () => {
    expect(ringOrientation(Array.from({ length: 5 }, () => [3, 4]))).toBe(0);
  });
});
