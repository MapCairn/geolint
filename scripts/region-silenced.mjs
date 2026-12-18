// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
/**
 * Prints how much of each country the working copy's outlines newly count as
 * inside a neighbour's region, against the outlines at a git ref (default
 * `origin/main`). Needs a build, so it is not part of `pnpm run check`:
 *
 *   pnpm run measure:silenced [ref] [step in degrees] [smallest share]
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { formatSilenced, silencedShares } from "./regionSilenced.mjs";

const ARTEFACT = "src/engine/regions/countries.json";
const DEFAULT_STEP = 0.1;
const DEFAULT_THRESHOLD = 0.01;

const root = path.resolve(import.meta.dirname, "..");
const [
  ref = "origin/main",
  step = DEFAULT_STEP,
  threshold = DEFAULT_THRESHOLD,
] = process.argv.slice(2);
const { createCountryIndex } = await import(
  pathToFileURL(path.join(root, "dist/engine/regions/index.js")).href
);

/** The outlines as a lookup, with the country codes the artefact lists. */
function outlinesOf(artefact) {
  const index = createCountryIndex(artefact);
  const codes = [...new Set(artefact.countries.map(({ code }) => code))];
  return { ...index, codes };
}

const before = outlinesOf(
  JSON.parse(
    execFileSync("git", ["show", `${ref}:${ARTEFACT}`], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 1 << 28,
    }),
  ),
);
const after = outlinesOf(
  JSON.parse(readFileSync(path.join(root, ARTEFACT), "utf8")),
);
process.stdout.write(
  `${formatSilenced(silencedShares(before, after, Number(step)), Number(threshold))}\n`,
);
