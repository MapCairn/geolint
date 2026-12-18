// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
/**
 * Measures how often the heuristic rules raise false alarms on public data.
 * It fetches each source in `scripts/falseAlarms.mjs` into memory (nothing is
 * written to disk), lints it with the built geolint, joins the heuristic
 * findings to the judgements recorded in
 * `docs/measurements/false-alarm-judgements.json`, and prints the counts as
 * Markdown with an evenly spaced sample of the findings not yet judged. It
 * needs the network and a build, so it is not part of `pnpm run check`:
 *
 *   pnpm run measure:false-alarms
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  evenlySpaced,
  featureIndexOf,
  formatSummary,
  groupByRegion,
  HEURISTIC_RULES,
  parseJudgements,
  SOURCES,
  summarise,
} from "./falseAlarms.mjs";

/** The most unjudged findings of one rule printed for a person to judge. */
const SAMPLE_SIZE = 20;

const root = path.resolve(import.meta.dirname, "..");
const { lintText, loadCountries, LintUsageError, VERSION } = await import(
  pathToFileURL(path.join(root, "dist/index.js")).href
);

const judgements = parseJudgements(
  readFileSync(
    path.join(root, "docs/measurements/false-alarm-judgements.json"),
    "utf8",
  ),
);

/** @type {Map<string, Promise<any>>} */
const downloads = new Map();

/**
 * Fetches a source once, however many sources share its address.
 *
 * @param {string} url
 */
function download(url) {
  const cached = downloads.get(url);
  if (cached !== undefined) {
    return cached;
  }
  const pending = fetch(url).then(async (response) => {
    if (!response.ok) {
      throw new Error(`${url} answered ${response.status}.`);
    }
    return response.json();
  });
  downloads.set(url, pending);
  return pending;
}

/**
 * Lints features as one FeatureCollection and keeps the heuristic findings,
 * each with the feature's stable id and name.
 *
 * @param {import("./falseAlarms.mjs").Source} source
 * @param {any[]} features
 * @param {string | undefined} region
 */
async function lintRun(source, features, region) {
  const text = JSON.stringify({ type: "FeatureCollection", features });
  const report = await lintText(text, {
    regions: region === undefined ? [] : [region],
    countries: loadCountries,
  });
  const findings = report.findings
    .filter((finding) => HEURISTIC_RULES.includes(finding.ruleId))
    .map((finding) => {
      const index = featureIndexOf(finding.path);
      const feature = index === undefined ? undefined : features[index];
      const id =
        source.idProperty === "id"
          ? feature?.id
          : feature?.properties?.[source.idProperty];
      return {
        rule: finding.ruleId,
        confidence: finding.confidence,
        feature: String(id ?? finding.path),
        name: String(feature?.properties?.[source.nameProperty] ?? ""),
        message: finding.message,
      };
    });
  return {
    source: source.id,
    region,
    featureCount: report.featureCount,
    findings,
  };
}

/**
 * Lints one source, by country when it names a region property, and counts
 * the features it could not check.
 *
 * @param {import("./falseAlarms.mjs").Source} source
 */
async function measureSource(source) {
  const { features } = await download(source.url);
  if (source.regionProperty === undefined) {
    return {
      runs: [await lintRun(source, features, undefined)],
      skipped: [],
    };
  }
  const { groups, missing } = groupByRegion(features, source.regionProperty);
  const runs = [];
  const skipped = [];
  if (missing > 0) {
    skipped.push({ reason: "no country code", features: missing });
  }
  for (const [region, group] of groups) {
    try {
      runs.push(await lintRun(source, group, region));
    } catch (error) {
      if (!(error instanceof LintUsageError)) {
        throw error;
      }
      skipped.push({
        reason: `no outline for ${region}`,
        features: group.length,
      });
    }
  }
  return { runs, skipped };
}

function commit() {
  return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim();
}

const lines = [
  `Measured on ${new Date().toISOString().slice(0, 10)} with geolint ${VERSION} at commit ${commit()}.`,
  "",
  "| Source | Licence | Features | Regions | Features skipped |",
  "| --- | --- | --- | --- | --- |",
];
const allRuns = [];
for (const source of SOURCES) {
  const { runs, skipped } = await measureSource(source);
  allRuns.push(...runs);
  const features = runs.reduce((sum, run) => sum + run.featureCount, 0);
  const regions = source.regionProperty === undefined ? "none" : runs.length;
  const skippedNote =
    skipped.length === 0
      ? "0"
      : skipped
          .map(({ reason, features: count }) => `${count} (${reason})`)
          .join("; ");
  lines.push(
    `| ${source.title} | ${source.licence} | ${features} | ${regions} | ${skippedNote} |`,
  );
}
const summary = summarise(allRuns, judgements);
const sample = HEURISTIC_RULES.flatMap((rule) =>
  evenlySpaced(
    summary.unjudged.filter((finding) => finding.rule === rule),
    SAMPLE_SIZE,
  ),
);
lines.push("", formatSummary({ rows: summary.rows, unjudged: sample }));
if (sample.length < summary.unjudged.length) {
  lines.push(
    `${summary.unjudged.length} findings have no judgement; ${sample.length} are listed, up to ${SAMPLE_SIZE} for each rule.`,
  );
}
process.stdout.write(`${lines.join("\n")}\n`);
