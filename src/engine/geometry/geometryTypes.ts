// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

/** Every GeoJSON geometry type: the ones that hold coordinates, and `GeometryCollection`, which holds others. */
export const GEOMETRY_TYPES: ReadonlySet<string> = new Set([
  "Point",
  "MultiPoint",
  "LineString",
  "MultiLineString",
  "Polygon",
  "MultiPolygon",
  "GeometryCollection",
]);
