# Comparison files

Eight small GeoJSON files behind the matrix in the README's "What it adds". Each has one feature and at most one problem.

| File                           | Problem                                  | Region used with geolint |
| ------------------------------ | ---------------------------------------- | ------------------------ |
| `valid.geojson`                | none                                     | ZA                       |
| `swapped-in-range.geojson`     | Cape Town written as latitude, longitude | ZA                       |
| `swapped-out-of-range.geojson` | Sydney written as latitude, longitude    | AU                       |
| `projected.geojson`            | British National Grid numbers            | GB                       |
| `clockwise-exterior.geojson`   | exterior ring runs clockwise             | ZA                       |
| `self-intersection.geojson`    | a bowtie ring that crosses itself        | ZA                       |
| `antimeridian.geojson`         | a line from 179.5 to -179.5 longitude    | FJ                       |
| `wrong-country.geojson`        | a point in Paris                         | ZA                       |

To repeat a run, give each file to the tool with the region in the table (geolint) or no option (geojsonhint):

```bash
npx @mapcairn/geolint --region ZA docs/comparison/clockwise-exterior.geojson
npx --package @mapbox/geojsonhint geojsonhint docs/comparison/clockwise-exterior.geojson
```

check-geojson, Turf and GDAL have no command for this job, so each was called from a script: `check` from `@placemarkio/check-geojson`, `booleanValid`, `kinks` and `booleanClockwise` from `@turf/*`, and, for GDAL, the query `SELECT ST_IsValid(geometry), ST_IsValidReason(geometry)` in the SQLite dialect over each file's layer, named after the file.
