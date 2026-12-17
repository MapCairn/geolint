// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import path from "node:path";
import {
  geoJsonSequenceReader,
  ndjsonReader,
} from "../engine/reader/delimited.js";
import { geoJsonReader } from "../engine/reader/geojson.js";
import type { Reader } from "../engine/types.js";

/** The names `--input-format` accepts, and the reader each one stands for. */
export const INPUT_FORMATS = {
  geojson: geoJsonReader,
  ndjson: ndjsonReader,
  "geojson-seq": geoJsonSequenceReader,
} as const satisfies Record<string, Reader>;

/** A name `--input-format` accepts. */
export type InputFormat = keyof typeof INPUT_FORMATS;

/** The file extensions that choose a format, compared in lower case. Any other extension is GeoJSON. */
const FORMAT_BY_EXTENSION: Readonly<Record<string, InputFormat>> = {
  ".ndjson": "ndjson",
  ".geojsonl": "ndjson",
  ".geojsons": "geojson-seq",
};

/** Whether `name` is an input format. */
export function isInputFormat(name: string): name is InputFormat {
  return Object.hasOwn(INPUT_FORMATS, name);
}

/** The format a file name stands for: by its extension, or GeoJSON when the extension says nothing. */
export function inputFormatOf(file: string): InputFormat {
  return FORMAT_BY_EXTENSION[path.extname(file).toLowerCase()] ?? "geojson";
}
