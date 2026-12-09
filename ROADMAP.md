# Roadmap

_Last reviewed: 2026-12-08. Reviewed every year, and sooner when a decision below changes._

This is what geolint intends to do, and what it will not do. Everything here is a plan, not a promise and not a delivery date. The project has one volunteer maintainer (see [`.github/GOVERNANCE.md`](.github/GOVERNANCE.md)), so the order can change. The [open issues](https://github.com/MapCairn/geolint/issues) are the detailed plan and hold the current state of each item, and [`docs/plans/`](docs/plans/README.md) holds the written plans for large changes.

## Direction

geolint should be the linter people run on GeoJSON before it reaches a map: it catches the mistakes that are valid JSON and valid GeoJSON but wrong data, says how sure it is, repairs only what has one right answer, and is small, fast and free to use anywhere.

## Priorities

The order the work is done in, as GitHub milestones. A milestone is an outcome a release note could carry; the issues in it are the detail and are not listed here. A milestone leaves this list in the pull request that closes its last issue, and the order is the maintainer's call.

The first release is done: `@mapcairn/geolint` 1.0.0 is on npm. In order:

1. [Works on real-world data](https://github.com/MapCairn/geolint/milestone/5): geolint reads newline-delimited GeoJSON and publishes how often its heuristics are wrong on public data, so a reader can judge whether to trust it.
2. [Easier to adopt](https://github.com/MapCairn/geolint/milestone/4): the comparison with other tools and the documentation a reader needs to run it in a pipeline.
3. [Name more projected systems](https://github.com/MapCairn/geolint/milestone/3): `projected-coords` names the national grids people meet in GeoJSON exports. Each grid is a small, separate change, so contributors can take them in parallel while the first two milestones are worked on.

Quality and process work sits in the [Maintenance](https://github.com/MapCairn/geolint/milestone/2) milestone. It is not ranked: it is done alongside the list above.

## Non-goals

The project does not intend to do these, and a pull request that does one will be declined.

- **Depending on MapCairn's code.** geolint stays Apache-2.0 and independent. MapCairn may depend on geolint; geolint never imports MapCairn.
- **Non-permissive dependencies.** Every production dependency is permissive (MIT, BSD, ISC, Apache-2.0, Unlicense, CC0, 0BSD).
- **Guessing fixes.** `--fix` repairs only what has one right answer. A swap, a projection or a country mismatch is reported, never rewritten.
- **Sending data anywhere.** geolint reads what it is given and writes only the fixed copy beside an input file, or, with `--write`, the repaired input file itself. It makes no network request.
- **Becoming a general GIS tool.** Reprojection, format conversion and editing belong to other tools. Another input format is a `Reader`, not a converter.
