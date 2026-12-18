# False alarms of the heuristic rules on public data

Five rules guess: `coordinate-order`, `projected-coords`, `antimeridian`, `null-island` and `region-mismatch`. This page counts how often they reported something on public GeoJSON that is believed to be correct, and what a person made of each finding. It is a small first measurement. It says how quiet the rules were on these sources; it does not measure how well they find real mistakes, and it is too small to give a false-alarm rate as a percentage.

## Result

Measured on 2026-12-18 with geolint 2.0.0 on the `main` branch after it, with the change that keeps both the 1:110m and the 1:50m country outlines (see the first two bullets below).

| Rule               | With a region | Features checked | Findings        | Judged | Correct | False alarms | Unclear |
| ------------------ | ------------- | ---------------- | --------------- | ------ | ------- | ------------ | ------- |
| `coordinate-order` | yes           | 7,609            | 0               | 0      | 0       | 0            | 0       |
| `coordinate-order` | no            | 10,783           | 0               | 0      | 0       | 0            | 0       |
| `projected-coords` | yes           | 7,609            | 0               | 0      | 0       | 0            | 0       |
| `projected-coords` | no            | 10,783           | 0               | 0      | 0       | 0            | 0       |
| `antimeridian`     | yes           | 7,609            | 0               | 0      | 0       | 0            | 0       |
| `antimeridian`     | no            | 10,783           | 0               | 0      | 0       | 0            | 0       |
| `null-island`      | yes           | 7,609            | 0               | 0      | 0       | 0            | 0       |
| `null-island`      | no            | 10,783           | 0               | 0      | 0       | 0            | 0       |
| `region-mismatch`  | yes           | 7,609            | 2 (both medium) | 2      | 0       | 1            | 1       |

`region-mismatch` does nothing without a region, so it has no row without one. Every finding was judged; there were too few to need a sample.

- **`coordinate-order` with a region:** no findings. Before the outlines changed it gave one false alarm at high confidence: Rothera Station (Antarctica), written in the right order, was outside the 1:110m `AQ` outline and its swap was inside it. The 1:50m outline of Antarctica holds the station.
- **`region-mismatch`:** two findings in 7,609 features. Melilla, a Spanish city on the coast of Morocco, is coded `ES` and placed in Morocco by the 1:50m outline, which Spain's outlines do not reach: a false alarm that the 1:110m outlines did not raise. Alofi, the capital of Niue, is coded `NZ` in the data and placed in Niue (`NU`) by the outlines: judged unclear, as it depends on what the data means by New Zealand (see "A region names one country" in the README's limitations). Before the change, Nsanje, a town at the southern tip of Malawi, 0.26 degrees from the 1:110m `MW` outline, was also reported as being in Mozambique; the 1:50m outline holds it.
- **`projected-coords`, `antimeridian` and `null-island`:** no findings in any of the 18,392 feature checks, so nothing to judge. That they stayed quiet on correct data is all this shows.

## Sources

| Source                                                                                                | Licence                                | Features | Linted with a region |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------- | -------- | -------------------- |
| [Natural Earth](https://www.naturalearthdata.com/) 5.1.2, admin 0 countries, 1:110m                   | Public domain                          | 177      | no                   |
| Natural Earth 5.1.2, admin 0 countries, 1:50m                                                         | Public domain                          | 242      | no                   |
| Natural Earth 5.1.2, admin 1 states and provinces, 1:50m                                              | Public domain                          | 294      | yes, 9 countries     |
| Natural Earth 5.1.2, populated places (simple), 1:10m                                                 | Public domain                          | 7,342    | no                   |
| The same populated places, grouped by country                                                         | Public domain                          | 7,315    | yes, 218 countries   |
| Natural Earth 5.1.2, airports, 1:10m                                                                  | Public domain                          | 893      | no                   |
| [USGS earthquake catalogue](https://earthquake.usgs.gov/fdsnws/event/1/), magnitude 5 and above, 2025 | Public domain (U.S. Geological Survey) | 2,129    | no                   |

Natural Earth is fetched from the `v5.1.2` tag of its GeoJSON repository, and the earthquakes from a fixed query of the USGS catalogue, so a rerun reads the same data unless the catalogue revises an event. The exact addresses are in `scripts/falseAlarms.mjs`. Nothing is written to disk and no data is committed or packaged.

With a region, each group of features is linted with its ISO 3166-1 alpha-2 code (the `iso_a2` property) as `--region`. Of the populated places, 27 were left out: 12 have no code (`-99`), and 15 are in places geolint has no outline for (French Guiana, Guadeloupe, Martinique, Réunion, Mayotte, Gibraltar, Svalbard).

## What the figures do not say

- **The sample is small and mostly one publisher.** Six of the seven sources are Natural Earth, and geolint's own country outlines are Natural Earth 1:110m and 1:50m. Linting Natural Earth places against Natural Earth outlines is a favourable case for `region-mismatch` and `coordinate-order`; data drawn from other sources, or more detailed data near borders and coasts, is likely to raise more.
- **Two sources are linted with a region:** points (the populated places) and polygons (the provinces of nine countries). No line data is included in any source.
- **Zero findings is not a false-alarm rate of zero.** It is zero findings on this data. A rule that stayed quiet here may still be wrong on other data, as the README's "Failure modes and limitations" describes.
- **The judgements are one person's reading** of each finding against the data and public facts about the place, recorded with a reason so they can be checked.

## Running it again

```bash
pnpm install --frozen-lockfile
pnpm run measure:false-alarms
```

It builds geolint, fetches the sources (it needs the network), lints them and prints the tables above, with the findings that have no judgement yet, up to 20 evenly spaced findings for each rule. It is not part of `pnpm run check`.

To judge a finding, add an entry to [`false-alarm-judgements.json`](false-alarm-judgements.json) with the source id, the region (left out when there is none), the feature's id (`ne_id` for Natural Earth, the event `id` for the USGS catalogue), the rule, a verdict (`correct`, `false-alarm` or `unclear`) and a reason. The script refuses an unknown verdict, an entry without a reason and a finding judged twice. Update this page with the new figures, the date and the commit.
