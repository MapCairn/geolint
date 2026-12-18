// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
/**
 * Measures how much of a country a change to the country outlines newly counts
 * as inside a neighbour's. A rule such as `region-mismatch` is quiet for a
 * position that is inside the region's outline, so every such cell is a place
 * where a real mismatch can no longer be reported. The pure part lives here;
 * `scripts/region-silenced.mjs` runs it on the committed outlines.
 */

/** How far beyond a country's box a neighbour's outline can reach, in degrees. */
const REACH_DEGREES = 1;

/**
 * @typedef {object} Outlines
 * @property {(code: string, x: number, y: number) => boolean} contains Whether the position is in the country, with its allowance.
 * @property {(x: number, y: number) => string | undefined} locate The country whose outline holds the position, with no allowance.
 * @property {(code: string) => readonly number[] | undefined} bounds The country's bounding box.
 * @property {readonly string[]} codes Every country code.
 */

/**
 * @typedef {object} Silenced
 * @property {string} country The country the cells are in.
 * @property {string} region The neighbour whose region now covers them.
 * @property {number} share The share of the country's cells that are newly inside the region.
 */

/**
 * The share of each country's grid cells that `after` counts as inside another
 * country's region and `before` does not. A cell belongs to the country that
 * `before.locate` finds. Pairs with no such cell are left out.
 *
 * @param {Outlines} before The outlines to compare against.
 * @param {Outlines} after The outlines being measured.
 * @param {number} step The grid spacing in degrees.
 * @returns {Silenced[]} Pairs by falling share.
 */
export function silencedShares(before, after, step) {
  const cells = new Map();
  const silenced = new Map();
  for (const country of before.codes) {
    const box = before.bounds(country);
    if (box === undefined) {
      continue;
    }
    const neighbours = before.codes.filter((code) =>
      reaches(before.bounds(code), box),
    );
    for (let x = box[0]; x <= box[2]; x += step) {
      for (let y = box[1]; y <= box[3]; y += step) {
        if (before.locate(x, y) !== country) {
          continue;
        }
        cells.set(country, (cells.get(country) ?? 0) + 1);
        for (const region of neighbours) {
          if (
            region !== country &&
            after.contains(region, x, y) &&
            !before.contains(region, x, y)
          ) {
            const key = `${country} ${region}`;
            silenced.set(key, (silenced.get(key) ?? 0) + 1);
          }
        }
      }
    }
  }
  return [...silenced]
    .map(([key, count]) => {
      const [country = "", region = ""] = key.split(" ");
      return { country, region, share: count / (cells.get(country) ?? 1) };
    })
    .sort((a, b) => b.share - a.share);
}

/** Whether a country's box, grown by `REACH_DEGREES`, meets the other's. */
function reaches(candidate, box) {
  return (
    candidate !== undefined &&
    candidate[0] - REACH_DEGREES <= box[2] &&
    candidate[2] + REACH_DEGREES >= box[0] &&
    candidate[1] - REACH_DEGREES <= box[3] &&
    candidate[3] + REACH_DEGREES >= box[1]
  );
}

/**
 * The pairs at or above a share, as a Markdown table.
 *
 * @param {Silenced[]} pairs The result of `silencedShares`.
 * @param {number} threshold The smallest share to list, from 0 to 1.
 * @returns {string} The table, or a sentence when no pair reaches it.
 */
export function formatSilenced(pairs, threshold) {
  const listed = pairs.filter(({ share }) => share >= threshold);
  if (listed.length === 0) {
    return `No country has ${(threshold * 100).toFixed(0)} per cent or more of its area newly inside a neighbour's region.`;
  }
  const rows = listed.map(
    ({ country, region, share }) =>
      `| ${country} | ${region} | ${(share * 100).toFixed(1)} |`,
  );
  return [
    "| In country | Newly inside region | Per cent of the country |",
    "| --- | --- | --- |",
    ...rows,
  ].join("\n");
}
