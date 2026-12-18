// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

/**
 * The parts of the false-alarm measurement that need no network: the sources,
 * grouping features by country, joining findings to the recorded judgements
 * and counting them. `scripts/false-alarms.mjs` fetches the data and lints it.
 */

/** The rules that guess, so whose findings can be false alarms on valid data. */
export const HEURISTIC_RULES = [
  "coordinate-order",
  "projected-coords",
  "antimeridian",
  "null-island",
  "region-mismatch",
];

/** The heuristic rules that check nothing without a region, so have no figures without one. */
const REGION_ONLY_RULES = ["region-mismatch"];

/** The verdicts a judgement can give. */
const VERDICTS = ["correct", "false-alarm", "unclear"];

const NATURAL_EARTH =
  "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson";
const NATURAL_EARTH_LICENCE = "Public domain (Natural Earth terms of use)";

/**
 * @typedef {object} Source
 * @property {string} id A short name, used in the judgements file.
 * @property {string} title What the data is.
 * @property {string} url Where it is fetched from, pinned to a fixed version.
 * @property {string} licence The terms the data is published under.
 * @property {string} idProperty The feature property that identifies a feature; `id` reads the feature's own `id` member.
 * @property {string} nameProperty The feature property that names a feature for a person reading the findings.
 * @property {string} [regionProperty] When set, the features are grouped by this property's ISO 3166-1 alpha-2 code and each group is linted with that code as its region.
 */

/** @type {readonly Source[]} */
export const SOURCES = [
  {
    id: "ne-110m-countries",
    title: "Natural Earth 5.1.2, admin 0 countries, 1:110m",
    url: `${NATURAL_EARTH}/ne_110m_admin_0_countries.geojson`,
    licence: NATURAL_EARTH_LICENCE,
    idProperty: "ne_id",
    nameProperty: "NAME",
  },
  {
    id: "ne-50m-countries",
    title: "Natural Earth 5.1.2, admin 0 countries, 1:50m",
    url: `${NATURAL_EARTH}/ne_50m_admin_0_countries.geojson`,
    licence: NATURAL_EARTH_LICENCE,
    idProperty: "ne_id",
    nameProperty: "NAME",
  },
  {
    id: "ne-50m-provinces-by-country",
    title: "Natural Earth 5.1.2, admin 1 states and provinces, 1:50m",
    url: `${NATURAL_EARTH}/ne_50m_admin_1_states_provinces.geojson`,
    licence: NATURAL_EARTH_LICENCE,
    idProperty: "ne_id",
    nameProperty: "name",
    regionProperty: "iso_a2",
  },
  {
    id: "ne-10m-places",
    title: "Natural Earth 5.1.2, populated places (simple), 1:10m",
    url: `${NATURAL_EARTH}/ne_10m_populated_places_simple.geojson`,
    licence: NATURAL_EARTH_LICENCE,
    idProperty: "ne_id",
    nameProperty: "name",
  },
  {
    id: "ne-10m-places-by-country",
    title: "Natural Earth 5.1.2, populated places (simple), 1:10m",
    url: `${NATURAL_EARTH}/ne_10m_populated_places_simple.geojson`,
    licence: NATURAL_EARTH_LICENCE,
    idProperty: "ne_id",
    nameProperty: "name",
    regionProperty: "iso_a2",
  },
  {
    id: "ne-10m-airports",
    title: "Natural Earth 5.1.2, airports, 1:10m",
    url: `${NATURAL_EARTH}/ne_10m_airports.geojson`,
    licence: NATURAL_EARTH_LICENCE,
    idProperty: "ne_id",
    nameProperty: "name",
  },
  {
    id: "usgs-2025-m5",
    title:
      "USGS earthquake catalogue, magnitude 5 and above, 2025-01-01 to 2026-01-01 (UTC)",
    url: "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=2025-01-01&endtime=2026-01-01&minmagnitude=5",
    licence: "Public domain (U.S. Geological Survey)",
    idProperty: "id",
    nameProperty: "place",
  },
];

const ALPHA_2 = /^[A-Za-z]{2}$/;

/**
 * Groups features by the ISO 3166-1 alpha-2 code in a property, in upper case.
 * A feature whose property is not a two-letter code (Natural Earth writes
 * `-99` for none) is counted in `missing` and left out.
 *
 * @param {readonly any[]} features
 * @param {string} property
 * @returns {{ groups: Map<string, any[]>, missing: number }}
 */
export function groupByRegion(features, property) {
  const groups = new Map();
  let missing = 0;
  for (const feature of features) {
    const code = feature.properties?.[property];
    if (typeof code !== "string" || !ALPHA_2.test(code)) {
      missing += 1;
      continue;
    }
    const key = code.toUpperCase();
    const group = groups.get(key) ?? [];
    group.push(feature);
    groups.set(key, group);
  }
  return { groups, missing };
}

/**
 * The index of the feature a finding's JSON pointer is in, or undefined when
 * the pointer is not inside `/features`.
 *
 * @param {string} pointer
 * @returns {number | undefined}
 */
export function featureIndexOf(pointer) {
  const match = /^\/features\/(\d+)(?:\/|$)/.exec(pointer);
  return match === null ? undefined : Number(match[1]);
}

/**
 * Up to `size` items spread evenly from the first to the last, so a sample to
 * judge is not only the start of a long list.
 *
 * @template T
 * @param {readonly T[]} items
 * @param {number} size
 * @returns {T[]}
 */
export function evenlySpaced(items, size) {
  if (items.length <= size) {
    return [...items];
  }
  if (size === 1) {
    return [items[0]];
  }
  const step = (items.length - 1) / (size - 1);
  return Array.from(
    { length: size },
    (_, index) => items[Math.round(index * step)],
  );
}

/**
 * The key a judgement is filed under: the source, the region (empty without
 * one), the feature's stable id and the rule.
 *
 * @param {{ source: string, region?: string, feature: string, rule: string }} finding
 * @returns {string}
 */
export function judgementKey({ source, region, feature, rule }) {
  return [source, region ?? "", feature, rule].join("|");
}

/**
 * Reads the judgements file into a map by `judgementKey`. It refuses an
 * unknown verdict, a judgement without a reason and a finding judged twice, so
 * the file stays something a person can repeat.
 *
 * @param {string} text
 * @returns {Map<string, any>}
 */
export function parseJudgements(text) {
  const { judgements } = JSON.parse(text);
  if (!Array.isArray(judgements)) {
    throw new Error("The judgements file needs a judgements list.");
  }
  const byKey = new Map();
  for (const judgement of judgements) {
    const key = judgementKey(judgement);
    if (!VERDICTS.includes(judgement.verdict)) {
      throw new Error(`Unknown verdict "${judgement.verdict}" for ${key}.`);
    }
    if (
      typeof judgement.reason !== "string" ||
      judgement.reason.trim() === ""
    ) {
      throw new Error(`The judgement of ${key} needs a reason.`);
    }
    if (byKey.has(key)) {
      throw new Error(`${key} is judged twice.`);
    }
    byKey.set(key, judgement);
  }
  return byKey;
}

/**
 * @typedef {object} RunFinding
 * @property {string} rule
 * @property {string} confidence
 * @property {string} feature The feature's stable id.
 * @property {string} name
 * @property {string} message
 */

/**
 * @typedef {object} Run
 * @property {string} source
 * @property {string | undefined} region
 * @property {number} featureCount
 * @property {readonly RunFinding[]} findings
 */

/**
 * Counts, for each heuristic rule with and without a region, the features
 * checked, the findings by confidence, and the judged findings by verdict, and
 * lists the heuristic findings that have no judgement yet.
 *
 * @param {readonly Run[]} runs
 * @param {Map<string, { verdict: string }>} judgements
 */
export function summarise(runs, judgements) {
  const rows = HEURISTIC_RULES.flatMap((rule) =>
    (REGION_ONLY_RULES.includes(rule) ? [true] : [true, false]).map(
      (withRegion) => ({
        rule,
        withRegion,
        features: 0,
        findings: 0,
        /** @type {Record<string, number>} */
        byConfidence: {},
        judged: 0,
        correct: 0,
        falseAlarms: 0,
        unclear: 0,
      }),
    ),
  );
  const unjudged = [];
  for (const run of runs) {
    const withRegion = run.region !== undefined;
    const modeRows = rows.filter((row) => row.withRegion === withRegion);
    for (const row of modeRows) {
      row.features += run.featureCount;
    }
    for (const finding of run.findings) {
      const row = modeRows.find((candidate) => candidate.rule === finding.rule);
      if (row === undefined) {
        continue;
      }
      row.findings += 1;
      row.byConfidence[finding.confidence] =
        (row.byConfidence[finding.confidence] ?? 0) + 1;
      const located = { source: run.source, region: run.region, ...finding };
      const judgement = judgements.get(judgementKey(located));
      if (judgement === undefined) {
        unjudged.push(located);
        continue;
      }
      row.judged += 1;
      countVerdict(row, judgement.verdict);
    }
  }
  return { rows, unjudged };
}

/**
 * @param {{ correct: number, falseAlarms: number, unclear: number }} row
 * @param {string} verdict
 */
function countVerdict(row, verdict) {
  if (verdict === "correct") {
    row.correct += 1;
  } else if (verdict === "false-alarm") {
    row.falseAlarms += 1;
  } else {
    row.unclear += 1;
  }
}

/**
 * @param {Record<string, number>} byConfidence
 * @returns {string}
 */
function confidenceNote(byConfidence) {
  const parts = Object.entries(byConfidence).map(
    ([confidence, count]) => `${confidence} ${count}`,
  );
  return parts.length === 0 ? "" : ` (${parts.join(", ")})`;
}

/**
 * The summary as Markdown: a table with a row for each rule and mode, then the
 * findings that still need a judgement.
 *
 * @param {ReturnType<typeof summarise>} summary
 * @returns {string}
 */
export function formatSummary({ rows, unjudged }) {
  const lines = [
    "| Rule | With a region | Features checked | Findings | Judged | Correct | False alarms | Unclear |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(
      (row) =>
        `| \`${row.rule}\` | ${row.withRegion ? "yes" : "no"} | ${row.features} | ${row.findings}${confidenceNote(row.byConfidence)} | ${row.judged} | ${row.correct} | ${row.falseAlarms} | ${row.unclear} |`,
    ),
  ];
  if (unjudged.length > 0) {
    lines.push("", "Findings with no judgement:", "");
    for (const finding of unjudged) {
      lines.push(
        `- ${finding.source}${finding.region === undefined ? "" : ` ${finding.region}`} \`${finding.rule}\` (${finding.confidence}) feature ${finding.feature} "${finding.name}": ${finding.message}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}
