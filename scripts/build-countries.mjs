// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
/**
 * Builds `src/engine/regions/countries.json`, the country outlines the region
 * rules use, from two Natural Earth admin-0 country files (public domain).
 *
 *   node scripts/build-countries.mjs <ne_110m_admin_0_countries.geojson> <ne_50m_admin_0_countries.geojson>
 *
 * Both outlines are kept for every country, as separate records with their own
 * tolerance. The 1:110m set is coarse and has a wide one; the 1:50m set is closer
 * to the real border and coast, has a narrow one, and also has the small
 * countries the 1:110m set leaves out (Monaco, the Vatican, Singapore and
 * others). A position is in a country when it is in either. The 1:50m rings are
 * simplified. Rings are quantised to 1e-4 degrees and delta encoded, which keeps
 * the artefact small.
 *
 * The committed artefact is formatted by Biome, so after writing the raw output
 * this script runs Biome's formatter on the file (from the repository's
 * dependencies), which gives the committed form back.
 *
 * The inputs are untrusted data: each file is checked against a pinned SHA-256
 * before it is read, and nothing in it is executed or used as a path.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The Natural Earth Vector repository commit the files were taken from. */
const SOURCE_COMMIT = "ca96624a56bd078437bca8184e78163e5039ad19";

const SOURCES = {
  coarse: {
    scale: "1:110m",
    path: "geojson/ne_110m_admin_0_countries.geojson",
    sha256: "6866c877d39cba9c357620878839b336d569f8c662d3cfab4cb1dbe2d39c977f",
    /** A position within this many degrees of an outline counts as inside it (the coast is coarse). */
    toleranceDegrees: 0.25,
    simplify: false,
  },
  fine: {
    scale: "1:50m",
    path: "geojson/ne_50m_admin_0_countries.geojson",
    sha256: "3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb",
    toleranceDegrees: 0.05,
    simplify: true,
  },
};

/** Coordinates are stored as whole multiples of 1/QUANTUM degrees. */
const QUANTUM = 10_000;
const OUTPUT = new URL("../src/engine/regions/countries.json", import.meta.url);
const MIN_RING_POINTS = 4;

/** Vertices that lie within this many degrees of the line between their neighbours are dropped from a 1:50m outline; well inside its tolerance. */
const SIMPLIFY_DEGREES = 0.02;

/** A ring whose box is smaller than this many times `SIMPLIFY_DEGREES` across is kept as it is (Monaco, the Vatican). */
const TINY_RING_FACTOR = 10;

function readChecked(path, source) {
  const bytes = readFileSync(path);
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== source.sha256) {
    throw new Error(
      `${path} is not the expected ${source.scale} file (sha256 ${actual}).`,
    );
  }
  return JSON.parse(bytes.toString("utf8"));
}

/** The ISO 3166-1 alpha-2 code of a feature: `ISO_A2`, else `ISO_A2_EH`, else none. */
function codeOf(properties) {
  for (const key of ["ISO_A2", "ISO_A2_EH"]) {
    const value = properties[key];
    if (typeof value === "string" && /^[A-Z]{2}$/.test(value)) {
      return value;
    }
  }
  return undefined;
}

/** The distance in degrees from the point to the segment. */
function segmentDistance([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSquared),
        );
  return Math.hypot(ax + t * dx - x, ay + t * dy - y);
}

/** Ramer-Douglas-Peucker: the points of `points[from..to]` that keep every dropped one within `SIMPLIFY_DEGREES` of the line. */
function dropVertices(points, from, to, keep) {
  let farthest = -1;
  let farthestDistance = SIMPLIFY_DEGREES;
  for (let i = from + 1; i < to; i++) {
    const distance = segmentDistance(points[i], points[from], points[to]);
    if (distance > farthestDistance) {
      farthest = i;
      farthestDistance = distance;
    }
  }
  if (farthest === -1) {
    return;
  }
  keep.add(farthest);
  dropVertices(points, from, farthest, keep);
  dropVertices(points, farthest, to, keep);
}

/** Whether the ring is too small to simplify: it fits in a box with a diagonal of a few times `SIMPLIFY_DEGREES`. */
function isTiny(points) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const diagonal = Math.hypot(
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys) - Math.min(...ys),
  );
  return diagonal < TINY_RING_FACTOR * SIMPLIFY_DEGREES;
}

/**
 * The ring with its inessential vertices dropped, or the ring itself when it is
 * tiny or when that would leave too few to be a ring. Only the 1:50m outlines
 * are simplified: the 1:110m ones already are.
 */
function simplified(points, simplify) {
  if (!simplify || isTiny(points)) {
    return points;
  }
  const keep = new Set([0, points.length - 1]);
  dropVertices(points, 0, points.length - 1, keep);
  const kept = points.filter((_, index) => keep.has(index));
  return kept.length < MIN_RING_POINTS ? points : kept;
}

/** A ring as flat integers: the first point, then each step from the one before. */
function encodeRing(ring, simplify) {
  const points = [];
  for (const [longitude, latitude] of simplified(ring, simplify)) {
    const x = Math.round(longitude * QUANTUM);
    const y = Math.round(latitude * QUANTUM);
    const last = points.at(-1);
    if (!last || last[0] !== x || last[1] !== y) {
      points.push([x, y]);
    }
  }
  if (points.length < MIN_RING_POINTS) {
    return undefined;
  }
  const flat = [];
  let px = 0;
  let py = 0;
  for (const [x, y] of points) {
    flat.push(x - px, y - py);
    px = x;
    py = y;
  }
  return flat;
}

function encodeGeometry(geometry, simplify) {
  const polygons =
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons
    .map((rings) =>
      rings
        .map((ring) => encodeRing(ring, simplify))
        .filter((ring) => ring !== undefined),
    )
    .filter((rings) => rings.length > 0);
}

function entriesFrom(collection, source) {
  const entries = [];
  for (const feature of collection.features) {
    const code = codeOf(feature.properties);
    if (code === undefined) {
      continue;
    }
    entries.push({
      code,
      tolerance: Math.round(source.toleranceDegrees * QUANTUM),
      polygons: encodeGeometry(feature.geometry, source.simplify),
    });
  }
  return entries;
}

const [coarsePath, finePath] = process.argv.slice(2);
if (!coarsePath || !finePath) {
  throw new Error(
    "Usage: node scripts/build-countries.mjs <110m file> <50m file>",
  );
}
const coarse = entriesFrom(
  readChecked(coarsePath, SOURCES.coarse),
  SOURCES.coarse,
);
const fine = entriesFrom(readChecked(finePath, SOURCES.fine), SOURCES.fine);
const countries = [...coarse, ...fine].sort(
  (a, b) => a.code.localeCompare(b.code) || b.tolerance - a.tolerance,
);

const artefact = {
  format: 1,
  source: {
    name: "Natural Earth admin-0 countries (public domain)",
    repository: "https://github.com/nvkelso/natural-earth-vector",
    commit: SOURCE_COMMIT,
    files: Object.values(SOURCES).map(({ scale, path, sha256 }) => ({
      scale,
      path,
      sha256,
    })),
    note: "Both outlines are kept. A country has a polygon list for each: the 1:110m outlines with a wide tolerance and the 1:50m ones, simplified, with a narrow one. A position is in the country when it is in either.",
  },
  quantum: QUANTUM,
  countries,
};
writeFileSync(OUTPUT, `${JSON.stringify(artefact)}\n`);
const biome = spawnSync(
  process.execPath,
  [
    fileURLToPath(
      new URL("../node_modules/@biomejs/biome/bin/biome", import.meta.url),
    ),
    "format",
    "--write",
    fileURLToPath(OUTPUT),
  ],
  { encoding: "utf8" },
);
if (biome.status !== 0) {
  throw new Error(`Biome could not format the artefact:
${biome.stdout}${biome.stderr}`);
}
process.stdout.write(
  `${countries.length} records (${coarse.length} at 1:110m, ${fine.length} at 1:50m) written.\n`,
);
