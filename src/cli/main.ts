// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { availableParallelism } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import type { Config, FileOptions } from "../engine/config.js";
import { errorMessage } from "../engine/errorMessage.js";
import { githubReportPieces } from "../engine/github.js";
import {
  activeRules,
  buildContext,
  LintUsageError,
  lintBytes,
} from "../engine/lint.js";
import { loadCountries } from "../engine/regions/index.js";
import {
  EXIT,
  exitCodeFor,
  type FailOn,
  type FileReport,
  jsonReportPieces,
  textReportPieces,
} from "../engine/report.js";
import { printable } from "../engine/reportText.js";
import { rules } from "../engine/rules/index.js";
import { sarifReportPieces } from "../engine/sarif.js";
import { VERSION } from "../engine/version.js";
import {
  type ConfigResolver,
  createResolver,
  findConfigFile,
  loadConfig,
} from "../node/config.js";
import { expandInputs, NoMatchError, STDIN } from "../node/files.js";
import { planFixInputs } from "../node/fixFile.js";
import {
  INPUT_FORMATS,
  type InputFormat,
  isInputFormat,
} from "../node/inputFormat.js";
import { type FileTask, lintFile } from "../node/lintFile.js";
import { mapInThreads } from "../node/pool.js";
import { type PieceOutput, writePieces } from "../node/writePieces.js";

/** The output formats the command can write. */
export const FORMATS = ["text", "json", "sarif", "github"] as const;

/** The values `--fail-on` takes. */
const FAIL_ON_VALUES: readonly FailOn[] = ["error", "warning"];

/** Everything the command needs from its surroundings, so a test can supply fakes. */
export interface CliIo {
  /** Where the report goes. A real stream is waited on when it is full; see `writePieces`. */
  readonly stdout: PieceOutput;
  readonly stderr: { write(text: string): void };
  /** The bytes of standard input. Called only when `-` is an input. */
  readonly stdin: () => AsyncIterable<Uint8Array>;
  /** The directory globs and relative paths are read from. */
  readonly cwd: string;
  /** The worker script that lints files for `--jobs`, which the built command keeps beside this file. */
  readonly workerUrl: URL;
  /** Whether the text report is coloured unless `--color` or `--no-color` says otherwise. Default off. */
  readonly color?: boolean;
}

const USAGE = `Usage: geolint [options] <file|glob|-> [...]

Lints GeoJSON for the mistakes people make beyond schema validation.

Options:
  --format <text|json|sarif|github>
                         How to print findings (default text); github writes
                         workflow annotations
  --input-format <geojson|ndjson|geojson-seq>
                         How to read the input (default: by extension, .ndjson and
                         .geojsonl are newline-delimited, .geojsons a text sequence,
                         anything else GeoJSON; standard input is GeoJSON)
  --region <code>        ISO 3166-1 alpha-2 country the data should be in; repeat for several
  --ignore <rule-id>     Leave a rule out; repeat for several
  --fail-on <error|warning>
                         The lowest severity that gives a failing exit code (default warning)
  --config <file>        Read this configuration file (default: the nearest geolint.config.json)
  --no-config            Do not read a configuration file
  --color, --no-color    Colour the severity in text output (default: on for a terminal)
  --jobs <n>             Lint files in n worker threads (default: the number of processors)
  --fix                  Write <name>.fixed.geojson (or .fixed.<ext> for a line-based file) with the safe
                         repairs applied (the original is not changed)
  --write                Apply the safe repairs to the file itself (implies --fix)
  --rules                List the rules and exit (with --format json, as JSON)
  -v, --version          Show the version
  -h, --help             Show this help

An input is a file, a glob, a directory (every .geojson, .ndjson, .geojsonl and
.geojsons file under it) or - for standard input. Exit codes: 0 clean, 1
warnings only, 2 errors, 3 unreadable or invalid input, a request that could
not be understood, or an unexpected failure.
`;

interface Parsed {
  readonly inputs: readonly string[];
  readonly format: (typeof FORMATS)[number];
  /** `--input-format`, or undefined to choose by file extension. */
  readonly inputFormat: InputFormat | undefined;
  readonly regions: readonly string[];
  readonly ignore: readonly string[];
  readonly jobs: number;
  readonly failOn: FailOn;
  /** The configuration file the user named, if any. */
  readonly config: string | undefined;
  readonly noConfig: boolean;
  /** `--color` (true), `--no-color` (false), or neither. */
  readonly color: boolean | undefined;
  /** `--fix` (`"copy"`), `--write` (`"write"`, with or without `--fix`), or neither. */
  readonly fix: FileTask["fix"];
  readonly listRules: boolean;
  readonly help: boolean;
  readonly version: boolean;
}

function parseJobs(raw: string | undefined): number {
  if (raw === undefined) {
    return availableParallelism();
  }
  if (!/^\d+$/.test(raw) || Number(raw) < 1) {
    throw new LintUsageError("--jobs needs a whole number of at least 1.");
  }
  return Number(raw);
}

function parseFormat(raw: string | undefined): Parsed["format"] {
  const format = FORMATS.find((candidate) => candidate === (raw ?? "text"));
  if (format === undefined) {
    throw new LintUsageError(
      `Unknown format ${raw}. Use one of: ${FORMATS.join(", ")}.`,
    );
  }
  return format;
}

function parseInputFormat(raw: string | undefined): InputFormat | undefined {
  if (raw === undefined || isInputFormat(raw)) {
    return raw;
  }
  throw new LintUsageError(
    `Unknown input format ${raw}. Use one of: ${Object.keys(INPUT_FORMATS).join(", ")}.`,
  );
}

function parseFailOn(raw: string | undefined): FailOn {
  const failOn = FAIL_ON_VALUES.find(
    (candidate) => candidate === (raw ?? "warning"),
  );
  if (failOn === undefined) {
    throw new LintUsageError(
      `Unknown --fail-on value ${raw}. Use one of: ${FAIL_ON_VALUES.join(", ")}.`,
    );
  }
  return failOn;
}

function parseColor(color: boolean, noColor: boolean): boolean | undefined {
  if (color && noColor) {
    throw new LintUsageError("--color and --no-color cannot be used together.");
  }
  return color || (noColor ? false : undefined);
}

/** How `--fix` and `--write` ask for a repair: `--write` implies `--fix` and replaces the file itself. */
function fixModeOf(fix: boolean, write: boolean): FileTask["fix"] {
  if (write) {
    return "write";
  }
  return fix ? "copy" : undefined;
}

/** Reads the arguments with `parseArgs`; the options it knows are the ones the usage text lists. */
function readArgs(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        format: { type: "string" },
        "input-format": { type: "string" },
        region: { type: "string", multiple: true },
        ignore: { type: "string", multiple: true },
        jobs: { type: "string" },
        "fail-on": { type: "string" },
        config: { type: "string" },
        "no-config": { type: "boolean" },
        color: { type: "boolean" },
        "no-color": { type: "boolean" },
        fix: { type: "boolean" },
        write: { type: "boolean" },
        rules: { type: "boolean" },
        version: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    // parseArgs only ever throws an Error that says what is wrong with the arguments.
    throw new LintUsageError((error as Error).message);
  }
}

function parse(argv: readonly string[]): Parsed {
  const { values, positionals } = readArgs(argv);
  return {
    inputs: positionals,
    format: parseFormat(values.format),
    inputFormat: parseInputFormat(values["input-format"]),
    regions: values.region ?? [],
    ignore: values.ignore ?? [],
    jobs: parseJobs(values.jobs),
    failOn: parseFailOn(values["fail-on"]),
    config: values.config,
    noConfig: values["no-config"] === true,
    color: parseColor(values.color === true, values["no-color"] === true),
    fix: fixModeOf(values.fix === true, values.write === true),
    listRules: values.rules === true,
    help: values.help === true,
    version: values.version === true,
  };
}

/** The widest rule id, severity and confidence, so the `--rules` columns line up. */
const RULE_ID_WIDTH = 22;
const SEVERITY_WIDTH = 8;
const CONFIDENCE_WIDTH = 7;

/** The `--rules` listing: one line for each rule. */
export function formatRules(): string {
  const lines = rules.map((rule) => {
    const notes = [
      rule.fixable ? "fixable" : undefined,
      rule.needsRegion ? "needs --region" : undefined,
    ].filter((note) => note !== undefined);
    const suffix = notes.length > 0 ? ` (${notes.join(", ")})` : "";
    return `${rule.id.padEnd(RULE_ID_WIDTH)} ${rule.severity.padEnd(SEVERITY_WIDTH)} ${rule.confidence.padEnd(CONFIDENCE_WIDTH)} ${rule.summary}${suffix}`;
  });
  return `${lines.join("\n")}\n`;
}

/** The `--rules` listing as JSON: one object for each rule. */
export function rulesJson(): string {
  const listed = rules.map((rule) => ({
    id: rule.id,
    severity: rule.severity,
    confidence: rule.confidence,
    summary: rule.summary,
    fixable: rule.fixable,
    needsRegion: rule.needsRegion,
  }));
  return `${JSON.stringify(listed, undefined, 2)}\n`;
}

/** What `--rules` prints in the chosen format; only text and JSON can list rules. */
function ruleListing(format: Parsed["format"]): string {
  switch (format) {
    case "text":
      return formatRules();
    case "json":
      return rulesJson();
    case "sarif":
    case "github":
      throw new LintUsageError(
        `--rules can print text or json, not ${format}.`,
      );
  }
}

/**
 * Lints the tasks one at a time, so a long list of files never holds more than
 * one open at once (the open-file limit is a real one).
 */
async function lintInSequence(
  tasks: readonly FileTask[],
): Promise<FileReport[]> {
  const reports: FileReport[] = [];
  for (const task of tasks) {
    reports.push(await lintFile(task));
  }
  return reports;
}

/** The configuration for the run, and the name to give it in notes. */
interface Settings {
  readonly config: Config;
  readonly resolver: ConfigResolver;
  /** The configuration file as the user can recognise it, or undefined when none is read. */
  readonly file: string | undefined;
}

/** The configuration file to read: the one `--config` names, else the nearest, else none. */
async function configFileFor(
  parsed: Parsed,
  io: CliIo,
): Promise<string | undefined> {
  if (parsed.noConfig && parsed.config !== undefined) {
    throw new LintUsageError(
      "--config and --no-config cannot be used together.",
    );
  }
  if (parsed.noConfig) {
    return undefined;
  }
  return parsed.config === undefined
    ? findConfigFile(io.cwd)
    : path.resolve(io.cwd, parsed.config);
}

/**
 * Finds and reads the configuration: the file named by `--config`, else the
 * nearest `geolint.config.json`, else none (and none at all for `--no-config`).
 */
async function loadSettings(parsed: Parsed, io: CliIo): Promise<Settings> {
  const file = await configFileFor(parsed, io);
  if (file === undefined) {
    return { config: {}, resolver: createResolver({}, io.cwd), file };
  }
  const config = await loadConfig(file);
  return { config, resolver: createResolver(config, path.dirname(file)), file };
}

/** Every region the configuration names, at the top and in the overrides. */
function configRegions(config: Config): string[] {
  return [
    ...(config.regions ?? []),
    ...(config.overrides ?? []).flatMap((override) => override.regions ?? []),
  ];
}

/**
 * The options for one file: what the configuration says, then the command line
 * on top. `--region` replaces the regions of every file, and `--ignore` turns a
 * rule off whatever the configuration set it to.
 */
function optionsFor(
  file: string | undefined,
  parsed: Parsed,
  settings: Settings,
  io: CliIo,
): FileOptions {
  const base = settings.resolver.optionsFor(
    file === undefined ? undefined : path.resolve(io.cwd, file),
  );
  const severity = Object.fromEntries(
    Object.entries(base.severity).filter(([id]) => !parsed.ignore.includes(id)),
  );
  return {
    regions: parsed.regions.length > 0 ? parsed.regions : base.regions,
    ignore: [...new Set([...base.ignore, ...parsed.ignore])],
    severity,
  };
}

/** Lints the files on disk, in worker threads when there is more than one file and more than one job. */
function lintFiles(
  tasks: readonly FileTask[],
  parsed: Parsed,
  io: CliIo,
): Promise<FileReport[]> {
  return parsed.jobs > 1 && tasks.length > 1
    ? mapInThreads<FileTask, FileReport>(io.workerUrl, tasks, parsed.jobs)
    : lintInSequence(tasks);
}

/** Lints standard input as the file `<stdin>`. */
async function lintStdin(
  parsed: Parsed,
  settings: Settings,
  io: CliIo,
): Promise<FileReport> {
  const report = await lintBytes(io.stdin(), {
    ...optionsFor(undefined, parsed, settings, io),
    countries: loadCountries,
    reader: INPUT_FORMATS[parsed.inputFormat ?? "geojson"],
  });
  return { file: "<stdin>", report };
}

/**
 * Lints every input and returns the reports in the order the inputs were
 * given. Standard input is named at most once (the expansion drops repeats),
 * so its report goes where `-` stood among the files.
 */
async function lintAll(
  files: readonly string[],
  parsed: Parsed,
  settings: Settings,
  io: CliIo,
): Promise<FileReport[]> {
  const named = new Set(
    parsed.inputs.map((input) => path.resolve(io.cwd, input)),
  );
  const tasks: FileTask[] = files
    .filter((file) => file !== STDIN)
    .map((file) => ({
      file,
      path: path.resolve(io.cwd, file),
      ...optionsFor(file, parsed, settings, io),
      fix: parsed.fix,
      inputFormat: parsed.inputFormat,
      skipLink: !named.has(path.resolve(io.cwd, file)),
    }));
  const fileReports = await lintFiles(tasks, parsed, io);
  const stdinAt = files.indexOf(STDIN);
  if (stdinAt === -1) {
    return fileReports;
  }
  return [
    ...fileReports.slice(0, stdinAt),
    await lintStdin(parsed, settings, io),
    ...fileReports.slice(stdinAt),
  ];
}

/** The report in the chosen format as pieces, so a very large one is never one string. */
function reportPieces(
  format: Parsed["format"],
  reports: readonly FileReport[],
  color: boolean,
): Iterable<string> {
  switch (format) {
    case "json":
      return jsonReportPieces(reports);
    case "sarif":
      return sarifReportPieces(reports, rules);
    case "github":
      return githubReportPieces(reports);
    case "text":
      return textReportPieces(reports, { color });
  }
}

/**
 * Writes one line to standard error with its control characters escaped, as
 * the text report escapes them, so a file name, a glob or input quoted in a
 * message cannot move the cursor, change colours or split the line. Every
 * line the command writes there comes through here; only the fixed usage
 * text does not.
 */
function warn(io: CliIo, line: string): void {
  io.stderr.write(`${printable(line)}\n`);
}

/**
 * Drops the files that an `ignores` glob matches, with a note on standard
 * error for each. A file found by a glob or a directory is never here: the
 * expansion already left it out, silently.
 */
function withoutIgnored(
  files: readonly string[],
  settings: Settings,
  io: CliIo,
): readonly string[] {
  return files.filter((file) => {
    const ignored =
      file !== STDIN && settings.resolver.ignored(path.resolve(io.cwd, file));
    if (ignored) {
      warn(
        io,
        `geolint: skipping ${file}: it matches "ignores" in ${settings.file}.`,
      );
    }
    return !ignored;
  });
}

/**
 * The files `--fix` will write copies of, or `--write` will repair. An input that is already a fixed copy
 * is left out with a note, and two inputs that would write the same copy are
 * refused (see `planFixInputs`). With `--write` a fixed copy is an ordinary
 * file, so every file is kept, as without `--fix`.
 */
function selectInputs(
  files: readonly string[],
  parsed: Parsed,
  io: CliIo,
): readonly string[] {
  if (parsed.fix !== "copy") {
    return files;
  }
  const plan = planFixInputs(files, io.cwd, parsed.inputFormat);
  for (const file of plan.skipped) {
    warn(io, `geolint: skipping ${file}: it is already a fixed copy.`);
  }
  return plan.inputs;
}

/**
 * Says what went wrong on standard error and gives the exit code. A request the
 * command could not understand is described as it is; anything else (a worker
 * that failed, a bug) is called unexpected. Both are exit 3: an unexpected
 * failure must never look like the "warnings only" code that a crashed process
 * would give.
 */
function reportFailure(error: unknown, io: CliIo): number {
  if (error instanceof LintUsageError || error instanceof NoMatchError) {
    warn(io, `geolint: ${error.message}`);
  } else {
    warn(io, `geolint: unexpected error: ${errorMessage(error)}`);
  }
  return EXIT.unreadable;
}

/**
 * The whole command, apart from process wiring: parses the arguments, lints the
 * inputs, writes the report and returns the exit code. It never calls
 * `process.exit` and never throws: a failure it did not expect is written to
 * standard error and gives exit code 3. Tests call it directly and the `bin`
 * shim passes the code on.
 */
export async function main(
  argv: readonly string[],
  io: CliIo,
): Promise<number> {
  try {
    const parsed = parse(argv);
    if (parsed.help) {
      io.stdout.write(USAGE);
      return EXIT.clean;
    }
    if (parsed.version) {
      io.stdout.write(`${VERSION}\n`);
      return EXIT.clean;
    }
    if (parsed.listRules) {
      io.stdout.write(ruleListing(parsed.format));
      return EXIT.clean;
    }
    if (parsed.inputs.length === 0) {
      warn(io, "geolint: no input given.");
      io.stderr.write(`\n${USAGE}`);
      return EXIT.unreadable;
    }
    if (parsed.fix !== undefined && parsed.inputs.includes(STDIN)) {
      throw new LintUsageError(
        "--fix and --write change a file, so they cannot be used with standard input.",
      );
    }
    activeRules(rules, parsed.ignore);
    const settings = await loadSettings(parsed, io);
    await buildContext({
      regions: [...parsed.regions, ...configRegions(settings.config)],
      countries: loadCountries,
    });
    const found = await expandInputs(parsed.inputs, io.cwd, (file) =>
      settings.resolver.ignored(file),
    );
    const files = selectInputs(withoutIgnored(found, settings, io), parsed, io);
    const reports = await lintAll(files, parsed, settings, io);
    for (const note of reports.flatMap((entry) => entry.notes ?? [])) {
      warn(io, note);
    }
    const color = parsed.color ?? io.color ?? false;
    await writePieces(reportPieces(parsed.format, reports, color), io.stdout);
    return exitCodeFor(reports, parsed.failOn);
  } catch (error) {
    return reportFailure(error, io);
  }
}
