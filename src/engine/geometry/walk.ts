// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { isObject, isPosition, pointer } from "../json.js";
import type { Position } from "./predicates.js";

/** The geometry types that hold coordinates, the one list the type and the sets derive from. */
export const LEAF_TYPES = [
  "Point",
  "MultiPoint",
  "LineString",
  "MultiLineString",
  "Polygon",
  "MultiPolygon",
] as const;

/** The geometry types that hold coordinates. A `GeometryCollection` holds others. */
export type LeafType = (typeof LEAF_TYPES)[number];

const LEAF_TYPE_SET: ReadonlySet<string> = new Set(LEAF_TYPES);

/** How deep nested `GeometryCollection`s are followed, so hostile input cannot exhaust the stack. */
export const MAX_COLLECTION_DEPTH = 32;

/** A geometry that holds coordinates, found anywhere in a feature. */
export interface LeafGeometry {
  readonly type: LeafType;
  /** The `coordinates` member as parsed. It may be malformed; use the helpers below. */
  readonly coordinates: unknown;
  /** Feature-relative JSON pointer of the geometry object, such as `/geometry` or `/geometry/geometries/1`. */
  readonly pointer: string;
}

/**
 * What has been worked out for the feature read last. The rules run one feature
 * at a time, so remembering a single feature gives every rule after the first a
 * free read, and holds on to one feature at most, however large the file is.
 */
interface FeatureView {
  readonly feature: object;
  readonly root: unknown;
  readonly nodes: readonly NodeSnapshot[];
  readonly leaves: readonly LeafGeometry[];
}

/**
 * What a geometry object held when it was read: the members the walk depends
 * on. A view is served only while every node still holds them, so a feature
 * changed in place is read again.
 */
interface NodeSnapshot {
  readonly node: Record<string, unknown>;
  readonly type: unknown;
  readonly coordinates: unknown;
  readonly geometries: unknown;
  readonly count: number;
}

function snapshot(node: Record<string, unknown>): NodeSnapshot {
  const { geometries } = node;
  return {
    node,
    type: node.type,
    coordinates: node.coordinates,
    geometries,
    count: Array.isArray(geometries) ? geometries.length : 0,
  };
}

function unchanged(view: FeatureView, root: unknown): boolean {
  return (
    view.root === root &&
    view.nodes.every(
      (seen) =>
        seen.node.type === seen.type &&
        seen.node.coordinates === seen.coordinates &&
        seen.node.geometries === seen.geometries &&
        (!Array.isArray(seen.geometries) ||
          seen.geometries.length === seen.count),
    )
  );
}

let lastView: FeatureView | undefined;

/**
 * A per-leaf memo. Its entries go when the leaf does, and the leaves of a
 * feature are held only by the result for the feature read last, so it holds
 * one feature's results at most.
 */
class LeafMemo<T> {
  private readonly results = new WeakMap<LeafGeometry, T>();

  get(leaf: LeafGeometry, read: (leaf: LeafGeometry) => T): T {
    const known = this.results.get(leaf);
    if (known !== undefined) {
      return known;
    }
    const result = read(leaf);
    this.results.set(leaf, result);
    return result;
  }
}

const linesMemo = new LeafMemo<readonly RunRef[]>();
const ringsMemo = new LeafMemo<readonly RingRef[]>();

function isLeafType(value: unknown): value is LeafType {
  return typeof value === "string" && LEAF_TYPE_SET.has(value);
}

function collect(
  geometry: unknown,
  at: string,
  depth: number,
  out: LeafGeometry[],
  nodes: NodeSnapshot[],
): void {
  if (!isObject(geometry)) {
    return;
  }
  nodes.push(snapshot(geometry));
  if (isLeafType(geometry.type)) {
    out.push({
      type: geometry.type,
      coordinates: geometry.coordinates,
      pointer: at,
    });
    return;
  }
  if (
    geometry.type === "GeometryCollection" &&
    Array.isArray(geometry.geometries) &&
    depth < MAX_COLLECTION_DEPTH
  ) {
    geometry.geometries.forEach((child: unknown, index: number) => {
      collect(child, pointer(at, "geometries", index), depth + 1, out, nodes);
    });
  }
}

/**
 * The geometry objects that hold coordinates in a feature, in document order,
 * with `GeometryCollection`s flattened to their members. Anything that is not a
 * readable geometry (a null geometry, an unknown type) is skipped, so a rule can
 * call this on any JSON value.
 *
 * Accepts a `Feature` (reads `geometry`) or a bare geometry object.
 *
 * The result for the feature asked about last is kept and shared by every
 * caller, which is why it is `readonly`: the rules never change a feature and
 * run one feature at a time, so the first rule to ask pays and the others reuse
 * it. A different feature replaces the entry, so one feature is held at most.
 * A value that is not an object is not cached. The result is served only while
 * the geometry objects hold the same `type`, `coordinates` and `geometries` as
 * when it was read, so a caller that replaces them in place gets a fresh read.
 * Changing a position inside an existing `coordinates` array needs no fresh
 * read, because the leaves hold that array itself.
 */
export function leafGeometries(feature: unknown): readonly LeafGeometry[] {
  if (!isObject(feature)) {
    return [];
  }
  const root = feature.type === "Feature" ? feature.geometry : feature;
  if (lastView?.feature === feature && unchanged(lastView, root)) {
    return lastView.leaves;
  }
  const out: LeafGeometry[] = [];
  const nodes: NodeSnapshot[] = [];
  collect(root, geometryPointer(feature), 0, out, nodes);
  lastView = { feature, root, nodes, leaves: out };
  return out;
}

/**
 * The feature-relative pointer of the geometry of a feature: `/geometry` for a
 * `Feature`, and the empty pointer for a bare geometry, which is its own geometry.
 */
export function geometryPointer(feature: unknown): string {
  return isObject(feature) && feature.type === "Feature" ? "/geometry" : "";
}

/** A readable position and where it is. */
export interface PositionRef {
  readonly position: Position;
  /** Feature-relative pointer of the position. */
  readonly pointer: string;
}

/** A line or ring: a run of readable positions and where it is. */
export interface RunRef {
  readonly positions: readonly Position[];
  /** Feature-relative pointer of the array of positions. */
  readonly pointer: string;
}

/** A polygon ring. */
export interface RingRef extends RunRef {
  /** Whether this is the first ring of its polygon, the exterior. */
  readonly isExterior: boolean;
  /** Feature-relative pointer of the polygon's array of rings. */
  readonly polygonPointer: string;
}

function readRun(value: unknown): Position[] | undefined {
  if (!Array.isArray(value) || !value.every(isPosition)) {
    return undefined;
  }
  return value as Position[];
}

function readLines(leaf: LeafGeometry): RunRef[] {
  const base = pointer(leaf.pointer, "coordinates");
  if (leaf.type === "LineString") {
    const positions = readRun(leaf.coordinates);
    return positions ? [{ positions, pointer: base }] : [];
  }
  if (leaf.type !== "MultiLineString" || !Array.isArray(leaf.coordinates)) {
    return [];
  }
  return leaf.coordinates.flatMap((line: unknown, index: number) => {
    const positions = readRun(line);
    return positions ? [{ positions, pointer: pointer(base, index) }] : [];
  });
}

/**
 * The lines of a `LineString` or `MultiLineString`; malformed lines are
 * skipped. Shared like `leafGeometries`, for the leaves of the feature read last.
 */
export function linesOf(leaf: LeafGeometry): readonly RunRef[] {
  return linesMemo.get(leaf, readLines);
}

function ringsOfPolygon(value: unknown, base: string): RingRef[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((ring: unknown, index: number) => {
    const positions = readRun(ring);
    return positions
      ? [
          {
            positions,
            pointer: pointer(base, index),
            isExterior: index === 0,
            polygonPointer: base,
          },
        ]
      : [];
  });
}

function readRings(leaf: LeafGeometry): RingRef[] {
  const base = pointer(leaf.pointer, "coordinates");
  if (leaf.type === "Polygon") {
    return ringsOfPolygon(leaf.coordinates, base);
  }
  if (leaf.type !== "MultiPolygon" || !Array.isArray(leaf.coordinates)) {
    return [];
  }
  return leaf.coordinates.flatMap((polygon: unknown, index: number) =>
    ringsOfPolygon(polygon, pointer(base, index)),
  );
}

/**
 * The rings of a `Polygon` or `MultiPolygon`; malformed rings are skipped.
 * Shared like `leafGeometries`, for the leaves of the feature read last.
 */
export function ringsOf(leaf: LeafGeometry): readonly RingRef[] {
  return ringsMemo.get(leaf, readRings);
}

/** The readable positions of a leaf geometry that pass a test, and where the first is. */
export interface PositionMatches {
  readonly positions: readonly Position[];
  /** The first match and its feature-relative pointer; undefined when nothing matched. */
  readonly first: PositionRef | undefined;
}

/**
 * Tests every readable position of a leaf geometry, in document order, the ones
 * a line or ring that is wholly readable holds and the readable members of a
 * `Point` or `MultiPoint`. It builds a JSON pointer only for the first match,
 * because a rule reports one finding for a geometry and a pointer for every
 * position costs more than the test.
 */
export function matchingPositions(
  leaf: LeafGeometry,
  test: (position: Position) => boolean,
): PositionMatches {
  const base = pointer(leaf.pointer, "coordinates");
  const positions: Position[] = [];
  let first: PositionRef | undefined;
  const scan = (
    items: readonly unknown[],
    pointerAt: (index: number) => string,
  ): void => {
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      if (isPosition(item) && test(item)) {
        first ??= { position: item, pointer: pointerAt(index) };
        positions.push(item);
      }
    }
  };
  scanLeaf(leaf, base, scan);
  return { positions, first };
}

type Scan = (
  items: readonly unknown[],
  pointerAt: (index: number) => string,
) => void;

/** Offers each run of candidate positions of a leaf, by kind, to `scan`. */
function scanLeaf(leaf: LeafGeometry, base: string, scan: Scan): void {
  switch (leaf.type) {
    case "Point":
      scan([leaf.coordinates], () => base);
      return;
    case "MultiPoint":
      if (Array.isArray(leaf.coordinates)) {
        scan(leaf.coordinates, (index) => pointer(base, index));
      }
      return;
    case "LineString":
    case "MultiLineString":
      scanRuns(linesOf(leaf), scan);
      return;
    case "Polygon":
    case "MultiPolygon":
      scanRuns(ringsOf(leaf), scan);
      return;
  }
}

function scanRuns(runs: readonly RunRef[], scan: Scan): void {
  for (const run of runs) {
    scan(run.positions, (index) => pointer(run.pointer, index));
  }
}
