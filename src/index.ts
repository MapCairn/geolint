// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

/**
 * The geolint lint engine: pure, with no Node built-in, so it runs in a browser
 * or a Worker as well as Node. The file helpers are in `@mapcairn/geolint/node`, and the command is the
 * `geolint` bin.
 */
export {
  type Config,
  type ConfigOverride,
  parseConfig,
  type RuleSetting,
} from "./engine/config.js";
export {
  FixError,
  type FixStats,
  fixFeature,
} from "./engine/fix.js";
export { type FixOptions, type FixRun, fixBytes } from "./engine/fixBytes.js";
export { formatGithub, githubReportPieces } from "./engine/github.js";
export {
  activeRules,
  buildContext,
  type CountryLoader,
  compareFindings,
  comparePaths,
  type LintOptions,
  type LintReport,
  LintUsageError,
  lintBytes,
  lintFeature,
  lintText,
} from "./engine/lint.js";
export type { Place } from "./engine/locate.js";
export {
  geoJsonSequenceReader,
  ndjsonReader,
} from "./engine/reader/delimited.js";
export { geoJsonReader } from "./engine/reader/geojson.js";
export {
  type CountryArtifact,
  type CountryRecord,
  createCountryIndex,
  loadCountries,
} from "./engine/regions/index.js";
export {
  EXIT,
  exitCodeFor,
  type FailOn,
  type FileReport,
  formatJson,
  formatText,
  jsonReportPieces,
  type Summary,
  summarize,
  type TextOptions,
  textReportPieces,
} from "./engine/report.js";
export { rules } from "./engine/rules/index.js";
export { formatSarif, sarifReportPieces } from "./engine/sarif.js";
export type {
  Confidence,
  CountryIndex,
  DocumentInfo,
  Finding,
  InputError,
  Reader,
  ReadResult,
  Rule,
  RuleContext,
  Severity,
  SourceFeature,
} from "./engine/types.js";
export { VERSION } from "./engine/version.js";
