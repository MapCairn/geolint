# Changelog

Each release adds a section headed `## <version>` above the previous one, written in the Release pull request (`docs/guides/releasing.md`). The release workflow publishes that section as the release notes, so a version without one cannot be released.

## 1.3.1

A dependency update: the spatial index library, flatbush, moves to 4.10.0.

### Changed

- flatbush 4.10.0, the spatial index library geolint uses. It is faster and fixes two bugs; its API is unchanged, so findings and `--fix` output are the same as in 1.3.0 ([#135](https://github.com/MapCairn/geolint/pull/135)).

## 1.3.0

geolint reads newline-delimited GeoJSON and GeoJSON text sequences (RFC 8142) as well as GeoJSON documents, and `--fix` repairs them line by line. `projected-coords` names three more national grids and, when only one system fits, prints the command that converts the data.

### Added

- Newline-delimited GeoJSON (`.ndjson`, `.geojsonl`) and GeoJSON text sequences (`.geojsons`), chosen by extension or by the new `--input-format <geojson|ndjson|geojson-seq>`, which is also how standard input is read in those formats. Both are read a line or record at a time, so memory follows the longest line, and the same data gives the same findings as the equivalent collection. `ndjsonReader` and `geoJsonSequenceReader` are exported from `@mapcairn/geolint` ([#130](https://github.com/MapCairn/geolint/pull/130)).
- A finding in a line-based file points at the value it is about, inside its line or record ([#154](https://github.com/MapCairn/geolint/pull/154)).
- A directory input also stands for the `.ndjson`, `.geojsonl` and `.geojsons` files under it ([#150](https://github.com/MapCairn/geolint/pull/150)).
- `--fix` and `--write` repair line-based files. Lines that needed nothing are copied exactly, a changed line is written as one line of compact JSON, and the copy keeps the extension (`rows.ndjson` gives `rows.fixed.ndjson`). In `@mapcairn/geolint/node`, `fixFile` and `planFixInputs` take an optional trailing format, and `fixedPathFor` takes one too and keeps the extension of a line-based file ([#157](https://github.com/MapCairn/geolint/pull/157)).
- ETRS-TM35FIN (`EPSG:3067`, Finland), MGI / Austria Lambert (`EPSG:31287`) and ETRS89 / Belgian Lambert 2008 (`EPSG:3812`) in `projected-coords`. The README's failure modes note that ETRS-TM35FIN ties with UTM zone 35N in Estonia and that Austria Lambert is read with no datum shift ([#122](https://github.com/MapCairn/geolint/pull/122), [#123](https://github.com/MapCairn/geolint/pull/123)).
- When exactly one system fits every position checked, a `projected-coords` finding ends with an `ogr2ogr` command that converts the data, worded as a guess to check first, and carries it in `data.command` ([#126](https://github.com/MapCairn/geolint/pull/126)).

### Changed

- The closing "N more" finding of `structure`, written when a feature has more problems than are shown, now sits at the feature's geometry (`/geometry` for a Feature), has the worst severity of the findings it stands for (it was always `error`), and reads "N more findings from the structure rule in this feature are not shown.", like the other rules. A run whose hidden findings are all warnings no longer exits with code 2 because of it ([#152](https://github.com/MapCairn/geolint/pull/152)).
- Each rule declares where its fix runs (`Rule.fixOrder`) and whether it can degrade data (`Rule.fixMayDegrade`); both are optional. `--fix` output is unchanged ([#141](https://github.com/MapCairn/geolint/pull/141)).

### Deprecated

- `FIX_ORDER`, exported from `@mapcairn/geolint`. Read each rule's `fixOrder` instead. It is now derived from the rules and holds the same ids in the same order as in 1.2.0; it will be removed in the next major version ([#165](https://github.com/MapCairn/geolint/pull/165)).

### Fixed

- An unexpected failure on one file is reported as that file's input error (exit code 3), and the reports of the other files are kept, with `--jobs 1` as well. Before, it ended the whole run ([#139](https://github.com/MapCairn/geolint/pull/139)).
- A worker thread that exits cleanly before replying no longer leaves the run waiting forever ([#139](https://github.com/MapCairn/geolint/pull/139)).
- `--fix` into a folder that cannot be written says `cannot write the fixed copy: ...` instead of blaming the input, as `--write` already did ([#139](https://github.com/MapCairn/geolint/pull/139)).

## 1.2.0

`projected-coords` names more national grids: New Zealand, Sweden and the South African Lo zones. A finding for data in one of them now names the system instead of saying that the numbers fit none of the systems geolint tries.

### Added

- NZTM2000 (`EPSG:2193`, New Zealand) and SWEREF99 TM (`EPSG:3006`, Sweden) in `projected-coords`, with and without `--region`. Thanks to @Akhilchary for this contribution ([#117](https://github.com/MapCairn/geolint/pull/117)).
- The ten Hartebeesthoek94 Lo zones of South Africa, Lo15 to Lo33 (`EPSG:2046` to `EPSG:2055`), in `projected-coords`. A Lo zone's two numbers are read as westing then southing, the axis order the EPSG registry gives, and the numbers repeat in every zone, so with `--region ZA` several zones usually tie. The README's failure modes say what that means for the guess ([#119](https://github.com/MapCairn/geolint/pull/119)).

### Changed

- The README has a sponsor section and badge, and the package manifest has a `funding` field, so commercial users can sponsor the project ([#116](https://github.com/MapCairn/geolint/pull/116)).

## 1.1.0

A configuration file, line and column numbers in findings, an in-place repair, and the command options people expect. It needs Node 22.20 or newer (1.0.0 needed Node 24).

### Added

- A configuration file, `geolint.config.json`, found by walking up from the working directory, with `--config <file>` and `--no-config`. It sets `regions`, `ignores`, the severity of each rule (`off`, `error`, `warning` or `info`) and per-file `overrides`. Options given on the command line win over the file. `config.schema.json` is shipped and exported for editors, and `parseConfig` and `loadConfig` are in the library ([#95](https://github.com/MapCairn/geolint/pull/95)).
- A line and column on every finding that comes from a file, found in a second streaming pass over only the files that have findings. Columns count characters. JSON findings gain `line` and `column` (the report `version` stays 1), SARIF results carry the region, and GitHub annotations sit on the line. Findings from standard input keep the JSON pointer only ([#97](https://github.com/MapCairn/geolint/pull/97)).
- `--write`, which applies the `--fix` repairs to the file itself instead of writing `<name>.fixed.geojson`. It leaves a read-only file, a file that changed while it was repaired and a file in a folder that cannot be written as they were, and says why ([#99](https://github.com/MapCairn/geolint/pull/99)).
- `--version` and `-v`, `-h`, a directory as an input (every `.geojson` file under it), `--fail-on <error|warning>`, `--color` and `--no-color`, `--format github` (workflow annotations) and `--rules --format json` ([#95](https://github.com/MapCairn/geolint/pull/95)).

### Changed

- Text output now reads `file:line:col: severity rule ...` for a finding that has a position. A script that reads the text output by pattern needs updating; the JSON report is the stable form to parse ([#97](https://github.com/MapCairn/geolint/pull/97)).
- Node 22.20 and newer are supported, tested in CI alongside Node 24 ([#95](https://github.com/MapCairn/geolint/pull/95)).
- A `geolint.config.json` in the working directory or a folder above it now changes what a run reports. Use `--no-config` for a run that must ignore it.

## 1.0.0

The first release of `@mapcairn/geolint`: a `geolint` command and a library that find the mistakes in GeoJSON that schema validation does not, and repair the ones with one right answer. It needs Node 24 or newer, and the lint engine runs in a browser or a Worker as well.

### Added

- The `geolint` command: `geolint <file|glob|->`, with `--format text|json|sarif`, `--region`, `--ignore`, `--fix`, `--jobs` and `--rules`. Exit codes are `0` clean, `1` warnings only, `2` errors and `3` for an unreadable input or a request the command could not understand.
- Thirteen rules: `structure`, `winding-order`, `unclosed-ring`, `self-intersection`, `duplicate-vertices`, `coordinate-order`, `projected-coords`, `deprecated-crs-member`, `precision`, `antimeridian`, `empty-geometry`, `null-island` and `region-mismatch`. Each finding names a JSON pointer to the place and says how sure the rule is.
- `--fix`, which writes `<name>.fixed.geojson` beside the input with the repairs that have one right answer (closing a ring, removing repeated vertices, rounding to seven decimals, turning a ring the right way round) and never changes the original.
- Text, JSON and SARIF 2.1.0 output, written a piece at a time so a very large report does not need to fit in memory.
- A library: `lintText`, `lintBytes`, `lintFeature`, `fixBytes`, `fixFeature`, the report formatters and `rules` from `@mapcairn/geolint`, and the Node file helpers from `@mapcairn/geolint/node`.
- Country outlines for `--region`, from Natural Earth (public domain), loaded only when a region is given.

### Stability

From 1.0.0 the command line options and exit codes, the rule ids, the JSON report (`"version": 1`) and the exports of `@mapcairn/geolint` and `@mapcairn/geolint/node` follow semantic versioning. A new rule can appear in a minor release and can add findings to a file that was clean before, so pin a minor version or use `--ignore` where a clean run must stay clean. The guesses a rule makes, and their limits, are listed in the README under "Failure modes and limitations".
