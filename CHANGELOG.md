# Changelog

Each release adds a section headed `## <version>` above the previous one, written in the Release pull request (`docs/guides/releasing.md`). The release workflow publishes that section as the release notes, so a version without one cannot be released.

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
