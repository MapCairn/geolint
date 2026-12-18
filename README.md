# geolint

[![npm](https://img.shields.io/npm/v/@mapcairn/geolint)](https://www.npmjs.com/package/@mapcairn/geolint)
[![licence](https://img.shields.io/npm/l/@mapcairn/geolint)](LICENSE)
[![Sponsor MapCairn](https://img.shields.io/badge/sponsor-MapCairn-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/MapCairn)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/MapCairn/geolint/badge)](https://scorecard.dev/viewer/?uri=github.com/MapCairn/geolint)

A linter for GeoJSON. It finds the mistakes people make that schema validation does not: latitude and longitude swapped, projected coordinates left in a file that claims to be WGS 84, rings wound the wrong way, polygons that cross themselves, shapes that cross the antimeridian without being split, features in the wrong country. It works for any country, and a region hint sharpens the guesses.

It is a `geolint` command and a library (`@mapcairn/geolint`). The library's lint engine is pure (no Node built-in), so it runs in a browser or a Worker as well as in Node.

It is for anyone who publishes or receives GeoJSON and wants to catch these mistakes before the data reaches a map: people preparing open data, people who review a pull request that changes a `.geojson` file, and tools that check uploads. Findings can be printed for a person, written as JSON, or written as SARIF for a code-scanning tool.

geolint is licensed under [Apache-2.0](LICENSE), so it can be used freely inside other toolchains, and its dependencies are permissive only.

## Install and use

geolint needs Node 24 or newer (CI runs the tests on Node 24 and 26). Run it without installing:

```bash
npx @mapcairn/geolint data.geojson
```

Or install it, as a command for a project or as a library:

```bash
npm install --save-dev @mapcairn/geolint
npm install --global @mapcairn/geolint
```

To build it from a clone instead, see "Developing".

```bash
geolint <file|glob|-> [...]
geolint data.geojson
geolint features.ndjson               # one feature on each line
geolint "data/**/*.geojson" --format sarif > geolint.sarif
geolint data/                         # every GeoJSON and line-based file under data/
cat data.geojson | geolint -
geolint --region ZA --region LS districts.geojson
geolint --fix data.geojson            # writes data.fixed.geojson, leaves data.geojson alone
geolint --write data.geojson          # repairs data.geojson itself
geolint --fail-on error data/         # warnings do not fail the run
geolint --rules
```

| Option                  | What it does                                                                                                                                                    |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--format <f>`          | `text` (the default), `json`, `sarif` or `github` (workflow annotations)                                                                                        |
| `--input-format <f>`    | `geojson`, `ndjson` or `geojson-seq`: how to read the input, whatever the file is called. The default is by extension (see below)                               |
| `--region <code>`       | An ISO 3166-1 alpha-2 country the data should be in, such as `ZA`. Repeat it for several                                                                        |
| `--ignore <rule-id>`    | Leave a rule out. Repeat it for several                                                                                                                         |
| `--fail-on <s>`         | `warning` (the default) or `error`: the lowest severity that gives a failing exit code                                                                          |
| `--config <file>`       | Read this configuration file instead of looking for `geolint.config.json`                                                                                       |
| `--no-config`           | Read no configuration file                                                                                                                                      |
| `--color`, `--no-color` | Colour the severity in text output. The default is colour on a terminal, off in a pipe, and `NO_COLOR` and `FORCE_COLOR` are honoured                           |
| `--fix`                 | Write `<name>.fixed.geojson` (or `<name>.fixed.<extension>` for a line-based file) with the safe repairs applied. The original is never changed (see `--write`) |
| `--write`               | Apply the safe repairs to the file itself. Implies `--fix`                                                                                                      |
| `--jobs <n>`            | Lint files in `n` worker threads. The output is the same for any `n`                                                                                            |
| `--rules`               | List the rules and exit. With `--format json`, print them as JSON                                                                                               |
| `--version`, `-v`       | Print the version                                                                                                                                               |

An input is a file, a glob, a directory or `-`. A directory stands for every `.geojson`, `.ndjson`, `.geojsonl` and `.geojsons` file under it (extensions compared in lower case), in name order, leaving out `node_modules`, folders that start with a dot and the `.fixed.geojson` copies that `--fix` writes. Other extensions are not guessed: a folder holds `package.json` and other files that are not GeoJSON, so name a `.json` file or use a glob.

The extension chooses how a file is read: `.ndjson` and `.geojsonl` are newline-delimited GeoJSON (one value, usually a Feature, on each line), `.geojsons` is a GeoJSON text sequence (RFC 8142: each record starts with a record separator, U+001E, and may run over several lines), and anything else is a GeoJSON document. Standard input is a GeoJSON document unless `--input-format` says otherwise, and `--input-format` overrides the extension for every input of the run. Blank lines are skipped. A line that is not a Feature (a bare geometry, say) is reported by `structure`. Findings use the pointers of the equivalent FeatureCollection, so `/features/1/...` is the second value, not the second line, and every rule works unchanged. A line that is not JSON ends the read of that file with an input error that names the line (exit code 3). `--fix` and `--write` repair these formats too, line by line (see below).

Exit codes: `0` clean, `1` warnings only, `2` errors, `3` an input that could not be read or is not valid JSON, or a request the command could not understand (an unknown option, rule or region), or an unexpected failure (one line on standard error: `geolint: unexpected error: ...`). Findings of `info` severity never change the code, and with `--fail-on error` neither do warnings. A rule's severity can be changed in the configuration file, and the code follows.

A finding names the file, the line and column, the severity, the rule, how sure the rule is (its confidence), a JSON pointer to the place, and a sentence:

```
parcels.geojson:4817:21: error self-intersection (high confidence) /features/12/geometry/coordinates/0 Ring crosses itself at 18.4, -33.9.
```

The line and column (columns count characters, from 1) are found in a second streaming pass over only the files that have findings, so a clean file is read once and no line table is built. Standard input has no position, because it cannot be read twice; its findings keep the pointer, except in a newline-delimited input or a text sequence, whose reader places each finding as it reads (see below). A finding about something missing is placed at the nearest value that exists. Only `\n` ends a line, so a file that uses lone `\r` breaks reports line 1. When a member name is repeated, the position is that of the first one, although `JSON.parse` (and so the rules) keep the last value. The library's `lintText` and `lintBytes` return findings with no `line` or `column` for GeoJSON; only the command adds them. With `ndjsonReader` or `geoJsonSequenceReader` as the `reader` option they carry the line and column of the value each finding is about, found as it reads (a finding about something missing is placed at the nearest value that exists, as for a document), so a finding points at the value inside its line or record. A JSON pointer works with `jq` (`jq '.features[12]' parcels.geojson`).

### Fixing

`--fix` repairs what has one right answer: it closes an open ring, removes repeated consecutive vertices, rounds coordinates to seven decimals and turns rings the right way round. It writes `<name>.fixed.geojson` beside the input and then lints that copy, so what you see is what is left to repair by hand. It applies the fixes in a fixed order until nothing changes, because one fix can create work for another. It never fixes a guess (a swap, a projection, a country mismatch). If the input is not valid JSON, or no feature needed a repair, nothing is written (and a note says so), and an older `.fixed.geojson` is left as it was. A file named twice, however its path is written, is read once.

For a newline-delimited file or a text sequence the copy keeps the extension (`rows.ndjson` gives `rows.fixed.ndjson`) and is repaired record by record: a line or record that needed nothing, the blank lines, the line ends, the indentation and a byte order mark are copied as they were, so a file with nothing to repair is not rewritten, and a record that changed is written as one line in the place of the old one (see below for what it keeps). A line that is not JSON, or text before the first record separator, writes nothing. When `--input-format` chooses a format that the file's extension does not name, the copy gets the extension of that format (`rows.txt` read as `ndjson` gives `rows.fixed.ndjson`), so it is read the same way again.

`--write` does the same repairs but replaces the input file with the result and writes no copy; the report that follows is of the repaired file. The new text is written beside the file and moved into place only when the whole input was read, so a file that is cut short, is not valid JSON, or needed no repair is not touched. A file that is read-only, that changed while it was being repaired, or whose folder cannot be written is left as it was, with a note that says why. A symbolic link named on the command line is written through, so the link stays and the file it points to changes, and the file keeps its permissions (on Windows, only the read-only attribute). A symbolic link to a file found through a directory or a glob is not written: it is linted as it is, with a note, so a link inside a folder cannot make `--write` change a file elsewhere. A directory input does not enter a linked folder, but a glob that names one (`linked/*.geojson`) does, and the files it matches there are written. The file is replaced, not rewritten, so a hard link to it keeps the old text, and owner, group and access lists are not carried over. Two names for one file (a link and its target) are not noticed: name each file once. Under `--write` a name ending `.fixed.geojson` is an ordinary input. Nothing keeps the old text, so use it on files that are in version control or backed up. Neither option reads standard input.

The copy is re-serialised: members other than `features` keep their order and values, a feature that needed nothing keeps its original text, and whitespace between features is not kept. In a feature that was repaired only the geometry is written again, as compact JSON; its other members keep the text of their values (less any line breaks), while the member names are written again and the white space between members is dropped.

### Configuration

A `geolint.config.json` says once what the options would say on every run. The command looks for it in the working directory and each folder above it and uses the first it finds; `--config <file>` names one and `--no-config` reads none. One file is used for the whole run, and every glob in it is relative to the folder that holds it.

```json
{
  "$schema": "./node_modules/@mapcairn/geolint/config.schema.json",
  "regions": ["ZA"],
  "ignores": ["build/**"],
  "rules": { "precision": "off", "null-island": "error" },
  "overrides": [
    { "files": ["fr/**"], "regions": ["FR"], "rules": { "coordinate-order": "off" } }
  ]
}
```

| Key         | What it does                                                                                                                                                                |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `regions`   | The same codes as `--region`                                                                                                                                                |
| `ignores`   | Globs of files not to lint. A file found through a directory or a glob is left out silently; one named on the command line is skipped with a note on standard error         |
| `rules`     | A rule id set to `off` (the same as `--ignore`), `error`, `warning` or `info`. A severity replaces the severity of every finding of that rule, and the exit code follows it |
| `overrides` | Each has `files` (globs) and may set `regions` and `rules`. They apply in order to a file they match: `regions` replaces the regions so far, `rules` merges key by key      |

The command line wins over the file: `--region` replaces the regions of every file, and `--ignore` turns a rule off whatever the file set it to. An unknown key, an unknown rule id or a bad value is an error (exit code 3) that names the key, so a typo is never silently ignored. The file is JSON only: a JavaScript config would run repository code during a lint. `config.schema.json` in the package gives an editor completion and checking for it.

A glob is matched against the path of the file relative to the folder of the configuration file, written with `/` on every system. A file outside that folder matches no glob, and standard input gets the top level only. A name that starts with a dot is not matched by `**`.

In CI, the `github` format turns each finding into an annotation on the file (the annotation sits on the finding's line; the message carries the JSON pointer):

```yaml
- run: npx @mapcairn/geolint --format github --fail-on error data/
```

For a pre-commit hook, `geolint --fail-on error <files>` with the changed `.geojson` files lints only those.

### Output formats

`--format json` writes `{ "version": 1, "files": [...], "summary": {...} }` with every finding, each with `line` and `column` when it has a position. `--format sarif` writes SARIF 2.1.0 for code-scanning tools: the rules are the tool's rule metadata, the JSON pointer is a logical location (each result's region is the finding's line and column, or line 1 for standard input, and the logical location is the JSON pointer), and the confidence is a property of the result. A Windows drive path becomes a `file:///C:/...` URI. Severity `info` is the SARIF level `note`. `--format github` writes one GitHub Actions workflow command for each finding (`::error file=a.geojson,title=rule::message`, with `info` as `notice`) and then the summary line.

## The library

```ts
import { lintText, loadCountries } from "@mapcairn/geolint";

const report = await lintText(geojsonString, { regions: ["ZA"], countries: loadCountries });
for (const finding of report.findings) {
  console.log(finding.ruleId, finding.path, finding.message);
}
```

`lintBytes` takes an async iterable of `Uint8Array` and streams it, so it works on a `fetch` body or a file. `formatText`, `formatJson`, `formatSarif` and `formatGithub` turn reports into one string of output, and `textReportPieces`, `jsonReportPieces`, `sarifReportPieces` and `githubReportPieces` give the same bytes as an iterable of pieces of about 64 KB, produced one at a time, which the command uses and which a report of more findings than a string can hold (about 580,000 in SARIF) needs (the command waits for standard output to drain between pieces), `fixBytes` streams a fixed copy of a document, `rules` lists the rules, and `parseConfig` checks a configuration object, `loadConfig` (in `@mapcairn/geolint/node`) reads one from a file, and `LintOptions.severity` gives a rule's findings a severity. The Node helpers (reading files, expanding globs, linting a file, writing a fixed copy beside a file, worker threads) are in `@mapcairn/geolint/node`; the command itself is the `geolint` bin.

`fixBytes` takes the same input as `lintBytes`, and options in the same style: `ignore`, `rules` and `reader` (GeoJSON by default, or `ndjsonReader` or `geoJsonSequenceReader` for a line-based input). It returns the fixed text as an async iterable of strings and the counts of features read and changed, which are final once the text has been read to its end. Reading the text throws a `FixError` when the input cannot be fixed (it is not valid JSON, or its root is not an object); discard what was written. An unknown rule id throws a `LintUsageError` straight away.

```ts
import { fixBytes, ndjsonReader } from "@mapcairn/geolint";

const run = fixBytes(chunks, { reader: ndjsonReader, ignore: ["precision"] });
let fixed = "";
for await (const piece of run.text) {
  fixed += piece;
}
console.log(`${run.stats.changed} of ${run.stats.features} features changed`);
```

A rule is a pure function `(feature, context) => Finding[]`, one file in `src/engine/rules` and one line in the registry. A `Reader` turns bytes into features and the document's own members, so another format can be added without touching a rule. Three are implemented: GeoJSON (`geoJsonReader`), newline-delimited GeoJSON (`ndjsonReader`) and GeoJSON text sequences (`geoJsonSequenceReader`); TopoJSON is not.

## Rules

| Rule                    | Severity                         | Confidence                             | Fix | What it finds                                                                                                                                      |
| ----------------------- | -------------------------------- | -------------------------------------- | --- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `structure`             | error (4th number: warning)      | high                                   | no  | A feature, geometry, position or bounding box that is not shaped as RFC 7946 says                                                                  |
| `winding-order`         | warning                          | high                                   | yes | An exterior ring that is not counter-clockwise, or a hole that is not clockwise                                                                    |
| `unclosed-ring`         | error                            | high                                   | yes | A polygon ring whose first and last positions differ                                                                                               |
| `self-intersection`     | error (touch, overlap: warning)  | high                                   | no  | A ring that crosses itself, touches itself or overlaps itself along a segment, or two rings of one polygon that cross; the finding gives the point |
| `duplicate-vertices`    | warning                          | high                                   | yes | Consecutive identical positions                                                                                                                    |
| `coordinate-order`      | warning with a region; else info | high or medium with a region; else low | no  | Latitude and longitude swapped                                                                                                                     |
| `projected-coords`      | error                            | high                                   | no  | Numbers that cannot be longitude and latitude, with the projected systems they probably come from, and a conversion command when one system fits   |
| `deprecated-crs-member` | warning (info: WGS 84, null)     | high                                   | no  | A `crs` member, which RFC 7946 removed; the URN form of EPSG:4326 stays a warning, as its axis order is latitude first                             |
| `precision`             | info                             | high                                   | yes | More than seven decimal places (about a centimetre of longitude or latitude)                                                                       |
| `antimeridian`          | warning                          | medium                                 | no  | A shape that crosses 180 degrees of longitude unsplit, or a longitude beyond 180                                                                   |
| `empty-geometry`        | warning (info for null)          | high (medium for null)                 | no  | A geometry with no coordinates, or a feature with a null geometry                                                                                  |
| `null-island`           | warning (info off a point)       | medium (low off a point)               | no  | A position at exactly 0, 0, often a default for a missing location                                                                                 |
| `region-mismatch`       | warning                          | medium                                 | no  | With `--region`: a feature that lies in a different country                                                                                        |

Run `geolint --rules` for the same list from the installed version. A finding's confidence says how sure the rule is that it is a mistake and not unusual valid data; the rule's severity says how serious the mistake is if it is one.

### How the guesses work

- **`coordinate-order` with `--region`** looks at up to 64 evenly spaced positions of each geometry. A position is suspect when, read as longitude and latitude, it is outside every named country and, with its two numbers swapped, it is inside one. A geometry whose sampled positions are all suspect is reported with high confidence; more than half, with medium.
- **`coordinate-order` without a region** reports only a position whose second number cannot be a latitude (above 90 in magnitude, up to 180) while the first could be one. It is info severity and low confidence. It never guesses from a position where both orders are valid.
- **`projected-coords`** tries Web Mercator, every UTM zone on WGS 84, the British National Grid, the Irish Transverse Mercator, Lambert-93, NZTM2000, SWEREF99 TM, ETRS-TM35FIN, Austria Lambert, Belgian Lambert 2008, Poland CS92 (EPSG:2180), Lithuania LKS94 (EPSG:3346), Latvia LKS-92 (EPSG:3059), Estonia L-EST97 (EPSG:3301), Luxembourg LUREF (EPSG:2169), Portugal TM06 (EPSG:3763), Iceland ISN2016 Lambert (EPSG:8088) and the ten Hartebeesthoek94 Lo zones of South Africa (EPSG:2046 to EPSG:2055) on the numbers and checks that the result lands in the system's own area of use. Without `--region` it cannot choose between systems that fit and lists them in a fixed order (it names UTM once, "zone not known"), and it names at most three, so a grid late in the order, such as the Polish or Baltic ones, is often not shown for numbers that earlier systems also fit; give `--region` to rank them. With `--region` it ranks the systems, UTM zones included, by how many positions land inside the country, and names the best three. When exactly one system fits every position checked, the message adds an `ogr2ogr` command for it (also in the finding's `data.command`) and says to check the system first; with several candidates it adds none. Adding a national grid is adding an entry to `src/engine/crs/systems.ts`.
- **`region-mismatch`** reports a feature only when at least half of its sampled positions are inside the outline of some other country. See the limitations below for why that is. It leaves a feature that a swap of latitude and longitude explains to `coordinate-order`, unless that rule is ignored (`--ignore coordinate-order`, or `off` in a configuration), when `region-mismatch` reports it.

## Failure modes and limitations

Read this before you trust the heuristic rules. How often they raised false alarms on a small sample of public data (Natural Earth and the USGS earthquake catalogue) is in [`docs/measurements/false-alarms.md`](docs/measurements/false-alarms.md).

- **Without `--region`, `coordinate-order` can see a swap only where one order is impossible.** Data written as latitude, longitude in the Asia-Pacific and the Americas (Perth, Sydney, Auckland, Tokyo, Anchorage, Honolulu) has a second number above 90, and is caught. A swap in Europe or Africa (Cape Town, Johannesburg, Nairobi, London, Paris) leaves two valid positions, and the rule is silent. It will not guess from one position, and it decides for a geometry only when every sampled position fits. It is info severity and low confidence for that reason.
- **Without `--region`, `projected-coords` cannot say which projected system the data uses.** Many sets of numbers fit several systems. It lists the ones that fit in a fixed order and says it cannot choose; it never states a zone. A system it does not know (state plane, most national grids) is not offered, and the message says so when nothing fits.
- **A swap is recognised with a region only when the swapped position is inside that region.** A swapped Marion Island is not recognised because the outlines lack the island. A swapped Nairobi checked against Tanzania is not recognised, because the swap lands in Kenya. A position in the open sea, or in a different country, whose swap happens to land inside the region is reported as swapped. A position that is inside the region in both orders (60 N, 60 E in Russia) is never reported.
- **The country outlines are coarse.** They are Natural Earth 1:110m (public domain), with 1:50m outlines added only for countries the 1:110m set leaves out (Monaco, the Vatican, San Marino, Liechtenstein, Singapore and about sixty more). At 1:110m a real coastline can be tens of kilometres from the drawn one, so a position within 0.25 degrees (about 28 km) of an outline counts as inside it (0.05 degrees for the 1:50m countries). The same allowance means a position within about 25 km of a land border counts as inside the neighbour too: San Diego for Mexico, Monaco for France or Italy. The allowance is in plain degrees and is not scaled for latitude.
- **Islands and overseas territories that the outlines leave out look like open sea.** The Canaries, the Balearics, Réunion, Martinique, Mayotte, Marion Island, the Chatham Islands, Stewart Island, Key West, Attu, the Azores and others are missing. `region-mismatch` stays quiet for them, because it reports a feature only when it can place the positions in another country; the cost is that it also stays quiet for a feature that really is in the open sea, and for an island the outlines lack, whichever country it belongs to.
- **`region-mismatch` tests at most 1,000 evenly spaced positions of a geometry.** A line or polygon that crosses a country without a vertex inside it can be reported (a two-point line from Windhoek to Maputo checked against South Africa). A polygon whose bounding box covers the whole country is exempt, except for a country that crosses the antimeridian (Fiji, Russia, the United States), whose bounding box spans every longitude.
- **A feature that is only partly swapped is reported only if more than half the sampled positions are swapped.**
- **`antimeridian` can be wrong near the poles and for shapes that really span more than 180 degrees of longitude.** It ignores a step along a pole and a step of exactly 360 degrees at one latitude. A polygon that really encloses a pole by running across all longitudes in one ring is treated as a polygon crossing the antimeridian only if its vertices jump by more than 180 degrees between neighbours at lower latitudes. A step to or from a position outside plus or minus 360 in longitude or plus or minus 90 in latitude is left to `projected-coords`.
- **`self-intersection` is exact for any longitude and latitude, not for any finite number.** The exact arithmetic it relies on assumes values between about 1e-150 and 1e150; outside that range intermediate products underflow or overflow, and points that are not collinear can be treated as collinear (below about 1e-162 and above about 1e154). It reports a ring touching itself, or running back over itself along a segment, as a warning, and does not report a hole that touches the exterior at a point (that is valid), or two polygons of a MultiPolygon that touch.
- **Some invalid geometry is not reported.** A hole that lies wholly outside its exterior is not reported. Neither are overlapping members of a MultiPolygon, or members that share a whole segment.
- **An open ring reports fewer crossings than its closed form,** because the closing edge is not part of it. `--fix` closes the ring, so it can reveal more crossings.
- **A region names one country, and the outlines give some territories a code of their own.** With `--region FR`, Papeete and the other French territories that have their own country code in the outlines (French Polynesia, Guadeloupe) are reported as a region mismatch, and so are Puerto Rico's positions with `--region US`. Istanbul falls in a gap in Turkey's 1:110m outline, so `region-mismatch` misses it.
- **The `ogr2ogr` command in a `projected-coords` finding is a guess, and geolint does not run it.** It names generic files (`in.geojson`, `out.geojson`), not the input file, and it appears only when one system fits every position checked, never for a UTM zone that is not known or a South African Lo zone (whose axes are westing then southing). A system that fits by chance, such as a national grid whose area of use covers the data, still gives a clean-looking file in the wrong place if it is wrong, so check the system before converting.
- **With a region, `projected-coords` ranks UTM zones by how many positions land in the country,** and for a large country several zones tie. The right zone is among the top three only most of the time: in a test of 44 places it was first for 30 and in the top three for 41.
- **`projected-coords` reads a Lo zone's two numbers as westing then southing,** the axis order the EPSG registry gives for Hartebeesthoek94 Lo15 to Lo33, so a file that writes them as easting then northing, or southing then westing, is not matched. The numbers repeat in every zone, so for South African data with `--region ZA` several zones usually tie and the right one is not always among the three named; the zone with the lowest central meridian is listed first. Without a region the Lo zones come after every other system, so they are named only when fewer than three others fit.
- **`projected-coords` cannot tell ETRS-TM35FIN (EPSG:3067) from UTM zone 35N,** because the two use the same projection. With a region whose data falls inside the Finnish system's area of use, such as Estonia, they tie, and EPSG:3067 is listed before EPSG:32635 (for Estonia the Estonian grid, EPSG:3301, comes before both). Austria Lambert (EPSG:31287) is on the MGI datum and geolint applies no datum shift, so its positions can be off by up to a few hundred metres; that is enough to find the country but not to place a point exactly. The same holds for LUREF (EPSG:2169), which is on the Luxembourg 1930 datum and the International 1924 ellipsoid. Estonia L-EST97 (EPSG:3301) is listed before ETRS-TM35FIN, so with `--region EE` the Estonian grid wins the tie with the Finnish one. The parameters of each national grid come from the EPSG registry (as published on spatialreference.org and epsg.io), and the area of use is the registry's.
- **On projected data `precision` also reports fractional metres,** and on a tie between systems with the same share `EPSG:3857` is listed ahead of a UTM zone, because Web Mercator comes first in the list of candidates.
- **`antimeridian` does not flag a step of exactly 180 degrees in longitude,** and flags one of 180.0000001.
- **A fourth number in a position is a `structure` warning,** and `--fix` leaves it unrounded.
- **A three-position ring that differs from closed only in altitude is not fixable.** Closing it would leave three positions, which is still not a ring, so `unclosed-ring` reports it as not fixable, `--fix` leaves it, and `structure` reports it.
- **`deprecated-crs-member` takes a `crs` name for WGS 84 at its word, except the URN form of EPSG:4326** (`urn:ogc:def:crs:EPSG::4326`), whose registry axis order is latitude then longitude. That one is a warning that points to `coordinate-order`. `EPSG:4326` and `CRS84` stay informational, as the numbers under them are normally longitude first, but the name proves nothing about the data.
- **A repeated `features` member is a `structure` error, and only the first array is checked.** `--fix` fixes the first and copies a later one through unchanged.
- **A syntax error reports the input error alone.** The checks on the document as a whole are not run when the input could not be read to its end; the features read before the error are still checked.
- **Some invalid polygons are not reported:** a hole identical to its exterior, a hole that encloses its exterior, one hole inside another, a hole that shares a segment with the exterior, and (as above) a hole wholly outside it.
- **`--fix` does not round a feature that rounding would damage.** Rounding to seven decimals can make a feature smaller than a metre cross itself or collapse onto repeated vertices. When that leaves more errors or more warnings than the other fixes do alone (counting the findings a report leaves out), or leaves more intersections in a polygon than `self-intersection` lists, the feature is repaired without rounding, and its `precision` finding stays. `winding-order` is not judged, and not fixed, for a ring with a step of more than 180 degrees of longitude (`antimeridian` reports it), because the planar test cannot tell which way such a ring goes round the globe.
- **`--fix` re-serialises the geometry of a feature that it repairs through `JSON.parse` and `JSON.stringify`.** Inside that geometry an integer larger than 2^53 loses precision, a number too large for a double becomes `null`, and a repeated key keeps only its last value. The values of the feature's other members (its `id`, its `properties`, foreign members) keep their text. When a feature repeats its `geometry` member, the last copy, the one that is read, is the one repaired. A bare geometry at the root, or in a line of a line-based file, is the geometry, so it is written again whole. A feature that needed nothing keeps its original text, and so does a line or record of a line-based file.
- **The Natural Earth Sudan outline crosses itself.** It is a known flaw in the source data. It does not harm the lookups (they use an even-odd rule), but linting that outline as a feature reports it.
- **Positions need a file.** Findings from standard input carry JSON pointers only. A malformed file reports a byte offset.
- **Memory follows the largest single feature and the findings,** not the file: features are read one at a time, but findings are kept until the end so that they can be sorted. A single polygon of a million vertices has to be parsed whole. A file with millions of findings holds them all, at about 170 to 200 bytes each (see "Performance"). The output is written a piece at a time, so its size is not limited by the length of a string. If writing fails partway (a closed pipe, which ends the command with exit code 3), the part already written stays on standard output, so a JSON or SARIF document may be cut short.
- **`--write` decides on a symbolic link by how it was given, not where it points.** A link found through a directory or a glob is never written, even when it points inside the same folder; a link named on the command line is written through, wherever it points. Name the link, or the file it points to, to repair it.
- **`--fix` writes a partly re-serialised copy** (see above), as does `--write` over the original, and fixes only the rules marked fixable.
- **The format is chosen by extension or `--input-format`, never from the content.** A newline-delimited file named `.geojson` fails with a message that says so (a second value on a new line), and a GeoJSON document named `.ndjson` fails at its first line with one input error and no findings. Only GeoJSON, newline-delimited GeoJSON and GeoJSON text sequences are read; TopoJSON is not, and a feature collection must be in one file. In the two line-based formats a column counts a text sequence's record separator as the first character of its line, and a record that `--fix` changes is rewritten as one line. Each line or record is parsed whole, so memory follows the longest one.
- **A severity set in the configuration applies to every finding of the rule.** A rule that reports some findings as errors and others as warnings (`self-intersection`, for a touch) reports them all at the severity you chose; `off` removes the rule for the file.

## Performance

The benchmark (`pnpm run bench`, after `pnpm run build`) generates a 1 MB, a 50 MB and a 500 MB FeatureCollection of small polygons (24 vertices each, six decimal places) and one polygon of 1,000,000 vertices, lints each in a fresh process with every rule on, and prints the time, the speed and the peak resident memory. `pnpm run bench:rules` times each rule on its own on a 1 MB input, so a slow rule shows up by name. The small polygons are star-shaped, so `self-intersection` proves them simple in one pass and does not sweep them (see below); the polygon of 1,000,000 vertices is a band between two zigzag edges, which is not star-shaped, so the sweep line does its full work on it.

Finding positions cost a second read of each file that has findings. On a 9 MB pretty-printed collection with 1,200 findings (1 in 50 features) the run took about 0.65 s instead of 0.45 s, measured on 2026-12-08; a file with no findings is read once and costs nothing extra. A finding that cannot be placed exactly (a missing member) stops the second pass finishing early, so that pass then reads the whole file.

Targets, set before any profiling: a FeatureCollection lints at 15 MB/s or better on one thread with peak memory under 400 MB whatever its size, and a polygon of 1,000,000 vertices lints in under 10 seconds with under 1 GB.

Results, with every rule on, one thread, each case started with `--max-semi-space-size=16` (see below), measured on 2026-11-23:

Machine: Apple M4, 10 logical processors, 16 GB memory, macOS (Darwin 27.2.0), Node 24.22.

| Input                           | Size     | Time   | Speed     | Peak memory | Features |
| ------------------------------- | -------- | ------ | --------- | ----------- | -------- |
| FeatureCollection, 1 MB         | 1.0 MB   | 0.03 s | 32.7 MB/s | 76 MB       | 1,456    |
| FeatureCollection, 50 MB        | 50.0 MB  | 0.85 s | 59.1 MB/s | 173 MB      | 72,403   |
| FeatureCollection, 500 MB       | 500.0 MB | 7.75 s | 64.5 MB/s | 246 MB      | 721,899  |
| One polygon, 1,000,000 vertices | 22.7 MB  | 0.71 s | 31.9 MB/s | 713 MB      | 1        |

Baseline for 1.2.0, recorded on 2026-12-17 (geolint 1.2.0, Node 24.22.3, pnpm 12.23.0, Apple M4 with 10 logical processors, 16 GB memory, macOS, Darwin 27.3.0, quiet machine, one run each). These figures are for comparing a later change on the same machine, not promises: they vary with the machine, the load and the Node version, so measure the unchanged code again before you say something moved.

`pnpm run bench`:

| Input                           | Size     | Time   | Speed     | Peak memory | Features | Findings |
| ------------------------------- | -------- | ------ | --------- | ----------- | -------- | -------- |
| FeatureCollection, 1 MB         | 1.0 MB   | 0.03 s | 37.9 MB/s | 85 MB       | 1,456    | 0        |
| FeatureCollection, 50 MB        | 50.0 MB  | 0.73 s | 68.8 MB/s | 263 MB      | 72,403   | 0        |
| FeatureCollection, 500 MB       | 500.0 MB | 6.97 s | 71.8 MB/s | 242 MB      | 721,899  | 0        |
| One polygon, 1,000,000 vertices | 22.7 MB  | 0.74 s | 30.6 MB/s | 707 MB      | 1        | 1        |

`pnpm run bench:rules` (1,456 features, 1 MB of JSON, one pass over all of them for each rule):

| Rule                  | Mean per pass | Per feature | Runs   |
| --------------------- | ------------- | ----------- | ------ |
| structure             | 0.24 ms       | 0.16 µs     | 1,701  |
| winding-order         | 1.20 ms       | 0.82 µs     | 335    |
| unclosed-ring         | 0.78 ms       | 0.53 µs     | 523    |
| self-intersection     | 1.35 ms       | 0.93 µs     | 296    |
| duplicate-vertices    | 1.50 ms       | 1.03 µs     | 267    |
| coordinate-order      | 1.16 ms       | 0.80 µs     | 345    |
| projected-coords      | 1.09 ms       | 0.75 µs     | 368    |
| deprecated-crs-member | 0.01 ms       | 0.01 µs     | 51,208 |
| precision             | 1.26 ms       | 0.87 µs     | 320    |
| antimeridian          | 1.22 ms       | 0.84 µs     | 328    |
| empty-geometry        | 0.04 ms       | 0.02 µs     | 11,421 |
| null-island           | 1.08 ms       | 0.74 µs     | 371    |

The speed target is met (33 to 65 MB/s), the polygon target is met (0.71 s, 713 MB) and so is the memory target for a collection (173 MB at 50 MB, 246 MB at 500 MB). Without the flag the same collections peaked at 248 MB and 389 MB when measured before the self-intersection change, also under 400 MB. The collections had no findings, and the polygon has one (a winding order warning): memory grows with the number of findings, because all of them are kept until the end to be sorted, at about 200 bytes each ([#12](https://github.com/MapCairn/geolint/issues/12) measured it and decided not to stream them out of the engine). Profiling showed that `self-intersection` (the exact sweep line) is about 80 percent of the CPU time on a collection of small polygons; the sweep is tracked in [#3](https://github.com/MapCairn/geolint/issues/3). To measure again, run `pnpm run build` and then `pnpm run bench`, on a quiet machine, with `-- --skip-large` to leave out the 500 MB file.

What a finding costs: `node --expose-gc bench/findings.mjs [megabytes]` (after `pnpm run build`) generates a collection in which every polygon is wound the wrong way, lints it and prints the heap the report keeps alive and the size of the text, JSON and SARIF output. On a 20 MB input (28,983 findings, 2026-11-24, same machine) the report holds 5.8 MB, about 200 bytes for each finding, and the output is 7.1 MB as text, 8.8 MB as JSON and 26.8 MB as SARIF, about 250, 305 and 930 characters for each finding. Findings are therefore small to keep; building the output costs more, and a string is limited to 536,870,888 characters. On a 500 MB input of the same kind (721,898 findings) the report holds 122 MB, the text is 179 MB and the JSON 221 MB, and the SARIF, 669 MB, is more than a string can hold, so `formatSarif` fails with `RangeError: Invalid string length`. The command writes it a piece at a time ([#56](https://github.com/MapCairn/geolint/issues/56)): on this input, with the output sent to a file, it takes 9 s and peaks at 632 MB for SARIF, 648 MB for JSON and 705 MB for text (the figures include linting). The command waits for standard output to drain between pieces, so a pipe read slowly does not make it hold the output: on a 200 MB input of the same kind, SARIF to a pipe peaked at 397 MB, and at 393 MB when the reader started 25 s late, where it had peaked at 1,916 MB and 2,025 MB before ([#61](https://github.com/MapCairn/geolint/issues/61)). The text output used to run out of memory there, because it built each escaped string one character at a time ([#55](https://github.com/MapCairn/geolint/issues/55)).

Where the memory went: the reader used to parse every feature of a 1 MB chunk of input as soon as the chunk arrived and queue them, so the parsed copies of a whole chunk were alive together and survived young-generation collections, which promoted them to the old generation, where they waited for a full collection. It now parses a feature when the linter asks for it. On the 50 MB collection that took peak memory from 418 MB to 248 MB without the flag (335 MB to 182 MB with it), and on the 500 MB collection from 509 MB to 389 MB without it. What is left is mostly V8's young generation, whose limit follows the machine's memory and not the input. Limiting it with `--max-semi-space-size=16` lowers peak memory further; the flag has to be given when node starts: `NODE_OPTIONS=--max-semi-space-size=16 geolint ...` for the command, or `node --max-semi-space-size=16 ...` for a program that embeds the library. Setting it later with `v8.setFlagsFromString` has no effect. `pnpm run bench` starts each case with it.

The sweep line is the expensive part of `self-intersection`, so the rule first tries a cheaper proof for each ring: if the ring goes once round the mean of its vertices, turning the same way at every vertex as seen from that point, it cannot meet itself, and no sweep is run. Every step is an exact orientation test or a comparison of coordinates, so a ring is accepted only when it is truly simple (for coordinates within about 1e-150 to 1e150: beyond that the orientation predicate can report points that are not collinear as collinear, and the sweep shares this limit, see [#28](https://github.com/MapCairn/geolint/issues/28)); a ring that is not star-shaped about that point, has a repeated vertex or is not closed is swept as before, at the cost of a check that stops at the first edge that fails it. On 28,983 of the benchmark's small polygons the rule took 222 ms before and 14 ms after (best of 9, same machine, Node 24.22); on 20,000 comb-shaped rings that are not star-shaped it took 136 ms before and 141 ms after, so the check costs about 4 percent where it does not help. How often real data is star-shaped depends on the data: rectangles, most buildings and rounded parcels are, courtyards and long winding shapes are not. The sweep itself is unchanged.

The rules share one view of each feature. Several rules read the same leaf geometries and rings, and each read used to walk and check the coordinates again. `leafGeometries`, `linesOf` and `ringsOf` in `src/engine/geometry/walk.ts` now keep the result for the feature read last and hand it to every rule after the first; a different feature replaces it, so one feature is held at most. On the 50 MB collection the benchmark went from 0.83 to 0.67 seconds (best of 3 each, 60 to 75 MB/s, about 20 percent) with peak memory unchanged (about 170 to 180 MB), on 2026-11-24, same machine. `pnpm run bench:rules` runs one rule at a time over the same features, so the shared view never helps there and its bookkeeping shows as up to 15 percent on the cheapest rules (`unclosed-ring` 0.40 to 0.46 ms); read the whole-file figure for the effect on a real run. A first version that kept the result for every feature in a `WeakMap` was no faster and raised peak memory to about 250 to 275 MB, and was dropped.

## What it adds

These are the tools people reach for first. The comparison is from their own documentation, and the matrix below from running each one on the files in [`docs/comparison`](docs/comparison), on 2026-12-18. Versions: geolint 1.3.1, `@mapbox/geojsonhint` 3.3.0, `@placemarkio/check-geojson` 0.1.14, Turf 7.5.1 (`@turf/boolean-valid`, `@turf/kinks` and `@turf/boolean-clockwise`) and GDAL 3.12.4 with GEOS 3.14.1, run through pyogrio 0.13.0.

| Tool                                                                                            | What it does                                                                                                                                                                         | What geolint adds                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [geojsonhint](https://github.com/mapbox/geojsonhint) (`@mapbox/geojsonhint`, ISC, archived)     | Checks a document against RFC 7946, with line numbers for each problem, and options to warn about precision and the right-hand rule                                                  | Checks for mistakes that are valid GeoJSON but wrong data (swapped order, projected numbers, crossing rings, the antimeridian, the wrong country), repairs some, streams large files |
| [check-geojson](https://github.com/placemark/check-geojson) (`@placemarkio/check-geojson`, MIT) | A parser and validator that reports errors with character-level positions. It only reports errors: no warnings for precision or the right-hand rule, and it ignores the `crs` member | The same kind of structure check, plus warnings and information, the heuristic rules, SARIF, `--fix`, a command with exit codes and a library that runs in a Worker                  |
| [Turf](https://github.com/Turfjs/turf) (`@turf/*`, MIT)                                         | A geospatial analysis library for JavaScript. It has no command and no rule set; the checks are separate functions (`booleanValid`, `kinks`, `booleanClockwise`) you call yourself   | A command and a library that report every problem in a file at once, with a position, a severity and a stable id, and the checks Turf does not have                                  |
| `ogrinfo` (GDAL)                                                                                | A general tool that prints a vector file's layers, schema, extent and features, and can run SQL on them. It is not a GeoJSON linter and has no rule set for GeoJSON mistakes         | A rule set for GeoJSON mistakes with stable ids and severities, with no GDAL install                                                                                                 |

Each check below was run on a one-problem file (the one named in the row), and a file with no problem gave no finding in any tool. "Yes" means the tool reported that problem on its own; "no" means it reported nothing.

| Check                                | geolint                                                            | geojsonhint | check-geojson | Turf                                        | GDAL                                         |
| ------------------------------------ | ------------------------------------------------------------------ | ----------- | ------------- | ------------------------------------------- | -------------------------------------------- |
| Swapped latitude and longitude       | Yes with `--region`; without it only where one order is impossible | No          | No            | No                                          | No                                           |
| Projected coordinates, likely system | Yes, names the likely systems                                      | No          | No            | No                                          | No (read as EPSG:4326)                       |
| Winding order                        | Yes, and `--fix` repairs it                                        | Yes         | No            | Yes, `booleanClockwise` gives the direction | No                                           |
| Self-intersection                    | Yes, with the point                                                | No          | No            | Yes with `kinks`; `booleanValid` says valid | Yes, `ST_IsValid` through the SQLite dialect |
| Antimeridian crossing                | Yes                                                                | No          | No            | No                                          | No                                           |
| Region mismatch                      | Yes with `--region`                                                | No          | No            | No                                          | No                                           |

How the cells were read:

- geolint was run as `geolint --region <code> <file>` on each file (ZA for the swapped Cape Town point and the Paris point, AU for the swapped Sydney point, GB for the projected point, FJ for the line over 180 degrees). Without `--region` the Cape Town swap gave no finding, the Sydney swap gave an info-level, low-confidence one, the projected point gave an error, and the Paris point gave none.
- geojsonhint reports the right-hand rule by default. On the bowtie file it printed the same message, because that ring happens to run clockwise; it does not look for crossings.
- Turf has no linter to run, so each function was called on the geometry. `booleanValid` returned true for the bowtie: it checks closure, ring length, spikes and a hole crossing the exterior, not a ring crossing itself.
- GDAL was run through pyogrio (the same library, not the `ogrinfo` binary) with the query `SELECT ST_IsValid(geometry), ST_IsValidReason(geometry)`.

Where another tool is the better choice:

- **GDAL** for any format but GeoJSON and for geometry validity beyond rings crossing. Its validity test also reported a hole lying outside its exterior (the "Hole lies outside shell" reason), which geolint does not report (see "Failure modes and limitations"). The two are cheap to use together.
- **Turf** when you are already computing on geometry in JavaScript and want to test or repair one shape in code (`kinks` and `booleanClockwise` are single calls). Use geolint to audit a whole file.
- **check-geojson** when you need a parse error for invalid JSON with a character position. geolint reports a byte offset.
- **geojsonhint** is archived; it is no longer maintained.

What geolint gives up: the character-level parse errors check-geojson gives for invalid JSON (it reports a byte offset), and GDAL's reach across formats.

## Dependencies

There are two direct runtime dependencies (three packages with `flatqueue`, which `flatbush` brings), all permissive, and all installed from the registry rather than copied in.

| Package                                                             | Licence   | Why                                                                                                                                                                             |
| ------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`robust-predicates`](https://github.com/mourner/robust-predicates) | Unlicense | Exact orientation tests (Shewchuk's adaptive arithmetic), so winding and intersection decisions never depend on a rounding error. Hand-written float comparisons were ruled out |
| [`flatbush`](https://github.com/mourner/flatbush)                   | ISC       | A static R-tree over the country polygons' bounding boxes, so a lookup touches only the polygons near a position (it brings `flatqueue`, also ISC)                              |

A test (`src/testing/licences.test.ts`, which `pnpm run lint` runs as `licence:deps`) fails if a production dependency has a licence outside MIT, BSD, ISC, Apache-2.0, Unlicense, CC0 and 0BSD, or is AGPL, GPL or LGPL. There is no JSON parsing library (a small scanner finds the feature boundaries and `JSON.parse` reads one feature at a time) and no argument parser (`node:util` is enough). The country outlines are Natural Earth admin-0 country polygons (public domain, no credit required), taken from the [natural-earth-vector](https://github.com/nvkelso/natural-earth-vector) repository at commit `ca96624a56bd078437bca8184e78163e5039ad19`: the 1:110m file (SHA-256 `6866c877d39cba9c357620878839b336d569f8c662d3cfab4cb1dbe2d39c977f`) and, for the countries it leaves out, the 1:50m file (`3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb`). `scripts/build-countries.mjs` checks both checksums, quantises the rings to 1e-4 degrees and writes `src/engine/regions/countries.json` (the output is then formatted with Biome, so the committed file is larger than the script's raw output); it is loaded only when a region is given.

## Developing

Building from a clone needs Node 24 or newer and pnpm 12 or newer. After the build, `node dist/cli/bin.js data.geojson` runs the command.

```bash
git clone https://github.com/MapCairn/geolint.git
cd geolint
pnpm install --frozen-lockfile
pnpm run build             # tsc, to dist/
pnpm test
pnpm run test:coverage     # the 100 percent floors
pnpm run lint
pnpm run smoke             # build, npm pack, install the tarball outside the repository, run it
pnpm run pack:lint         # build, then publint and Are the Types Wrong? over the packed package
pnpm run bench             # the benchmark; run the build first
pnpm run bench:rules
pnpm run measure:false-alarms  # build, fetch public data, count the heuristic findings; needs the network
```

Each rule has a passing and a failing fixture in `fixtures/<rule-id>/`, which one test runs through the whole engine. [`.github/CONTRIBUTING.md`](.github/CONTRIBUTING.md) says how to send a change, [`AGENTS.md`](AGENTS.md) holds the working rules for people and coding agents, [`ATTRIBUTIONS.md`](ATTRIBUTIONS.md) has the data and software credits, [`ROADMAP.md`](ROADMAP.md) says what is planned and what is not, and [`docs/plans/0001-geolint.md`](docs/plans/0001-geolint.md) is the design.

## Sponsor geolint

geolint is free and stays free, and it is built and kept up by one small team. If your company runs it in a pipeline or ships it in a product, please [sponsor MapCairn on GitHub](https://github.com/sponsors/MapCairn). Commercial use is what keeps the project maintained: your sponsorship pays for new rules, fixes, the region data behind the guesses and the documentation. A monthly sponsorship is easy to put on a company card, and GitHub issues a receipt for it. Individuals are just as welcome.

Sponsoring buys no features, priority or access: geolint is the same for everyone.

## Licence

Apache-2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). Contributions are licensed under Apache-2.0 too. Report a vulnerability privately as [`.github/SECURITY.md`](.github/SECURITY.md) says.
