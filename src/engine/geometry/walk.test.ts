// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pointer } from "../json.js";
import type { Position } from "./predicates.js";
import {
  type LeafGeometry,
  leafGeometries,
  matchingPositions,
} from "./walk.js";

function leaf(geometry: unknown): LeafGeometry {
  const [first] = leafGeometries({ type: "Feature", geometry });
  return first as LeafGeometry;
}

const NEGATIVE = (position: Position): boolean => (position[0] as number) < 0;

describe("matchingPositions", () => {
  it("points a Point at its coordinates", () => {
    const found = matchingPositions(
      leaf({ type: "Point", coordinates: [-1, 2] }),
      NEGATIVE,
    );
    expect(found.positions).toEqual([[-1, 2]]);
    expect(found.first).toEqual({
      position: [-1, 2],
      pointer: "/geometry/coordinates",
    });
  });

  it("finds nothing in a Point that is not a position or does not match", () => {
    for (const coordinates of [[], [1, 2], "x", null, [Number.NaN, 1]]) {
      expect(
        matchingPositions(leaf({ type: "Point", coordinates }), NEGATIVE),
      ).toEqual({ positions: [], first: undefined });
    }
  });

  it("points a MultiPoint match at its index and skips unreadable members", () => {
    const found = matchingPositions(
      leaf({
        type: "MultiPoint",
        coordinates: [[1, 1], "x", [-2, 0], [-3, 0]],
      }),
      NEGATIVE,
    );
    expect(found.positions).toEqual([
      [-2, 0],
      [-3, 0],
    ]);
    expect(found.first?.pointer).toBe("/geometry/coordinates/2");
  });

  it("finds nothing in a MultiPoint whose coordinates are not an array", () => {
    expect(
      matchingPositions(
        leaf({ type: "MultiPoint", coordinates: {} }),
        NEGATIVE,
      ),
    ).toEqual({ positions: [], first: undefined });
  });

  it("points a LineString, ring and MultiPolygon match at its place in the document", () => {
    expect(
      matchingPositions(
        leaf({
          type: "LineString",
          coordinates: [
            [1, 0],
            [-1, 0],
          ],
        }),
        NEGATIVE,
      ).first?.pointer,
    ).toBe("/geometry/coordinates/1");
    expect(
      matchingPositions(
        leaf({
          type: "MultiLineString",
          coordinates: [
            [
              [1, 0],
              [2, 0],
            ],
            [
              [1, 0],
              [-1, 0],
            ],
          ],
        }),
        NEGATIVE,
      ).first?.pointer,
    ).toBe("/geometry/coordinates/1/1");
    expect(
      matchingPositions(
        leaf({
          type: "Polygon",
          coordinates: [
            [
              [1, 0],
              [2, 0],
              [2, 1],
              [1, 0],
            ],
            [
              [1, 0],
              [-2, 0],
              [2, 1],
              [1, 0],
            ],
          ],
        }),
        NEGATIVE,
      ).first?.pointer,
    ).toBe("/geometry/coordinates/1/1");
    expect(
      matchingPositions(
        leaf({
          type: "MultiPolygon",
          coordinates: [
            [
              [
                [1, 0],
                [2, 0],
                [-2, 1],
                [1, 0],
              ],
            ],
          ],
        }),
        NEGATIVE,
      ).first?.pointer,
    ).toBe("/geometry/coordinates/0/0/2");
  });

  it("skips a whole run that has a position it cannot read, as the walkers do", () => {
    const found = matchingPositions(
      leaf({
        type: "LineString",
        coordinates: [[-1, 0], "x", [-2, 0]],
      }),
      NEGATIVE,
    );
    expect(found).toEqual({ positions: [], first: undefined });
  });

  it("agrees with testing every position and building every pointer", async () => {
    const positionArb = fc.tuple(
      fc.integer({ min: -5, max: 5 }),
      fc.integer({ min: -5, max: 5 }),
    );
    await fc.assert(
      fc.property(
        fc.array(fc.array(positionArb, { minLength: 4, maxLength: 8 }), {
          minLength: 1,
          maxLength: 3,
        }),
        (rings) => {
          const found = matchingPositions(
            leaf({ type: "Polygon", coordinates: rings }),
            NEGATIVE,
          );
          const expected: { position: Position; pointer: string }[] = [];
          rings.forEach((ring, ringIndex) => {
            ring.forEach((position, index) => {
              if (NEGATIVE(position)) {
                expected.push({
                  position,
                  pointer: pointer("/geometry/coordinates", ringIndex, index),
                });
              }
            });
          });
          expect(found.positions).toEqual(expected.map((e) => e.position));
          expect(found.first).toEqual(expected[0]);
        },
      ),
    );
  });
});

describe("leafGeometries after a feature is changed in place", () => {
  it("reads a geometry that replaces the old one", () => {
    const feature: { type: string; geometry: unknown } = {
      type: "Feature",
      geometry: { type: "Point", coordinates: [1, 2] },
    };
    expect(leafGeometries(feature)[0]?.coordinates).toEqual([1, 2]);
    feature.geometry = { type: "Point", coordinates: [3, 4] };
    expect(leafGeometries(feature)[0]?.coordinates).toEqual([3, 4]);
  });

  it("reads coordinates and a type that were replaced in the same geometry", () => {
    const geometry: { type: string; coordinates: unknown } = {
      type: "Point",
      coordinates: [1, 2],
    };
    const feature = { type: "Feature", geometry };
    expect(leafGeometries(feature)[0]?.coordinates).toEqual([1, 2]);
    geometry.coordinates = [5, 6];
    expect(leafGeometries(feature)[0]?.coordinates).toEqual([5, 6]);
    geometry.type = "MultiPoint";
    geometry.coordinates = [[5, 6]];
    expect(leafGeometries(feature)[0]?.type).toBe("MultiPoint");
  });

  it("reads members added to a GeometryCollection", () => {
    const geometries: unknown[] = [{ type: "Point", coordinates: [1, 2] }];
    const feature = {
      type: "Feature",
      geometry: { type: "GeometryCollection", geometries },
    };
    expect(leafGeometries(feature)).toHaveLength(1);
    geometries.push({ type: "Point", coordinates: [3, 4] });
    expect(leafGeometries(feature)).toHaveLength(2);
  });

  it("reads a feature whose type changed between a Feature and a bare geometry", () => {
    const value: { type: string; geometry?: unknown; coordinates?: unknown } = {
      type: "Feature",
      geometry: { type: "Point", coordinates: [1, 2] },
    };
    expect(leafGeometries(value)).toHaveLength(1);
    value.type = "Point";
    value.coordinates = [7, 8];
    expect(leafGeometries(value)[0]?.coordinates).toEqual([7, 8]);
  });

  it("serves the same result for an unchanged feature", () => {
    const feature = {
      type: "Feature",
      geometry: { type: "Point", coordinates: [1, 2] },
    };
    expect(leafGeometries(feature)).toBe(leafGeometries(feature));
  });
});
