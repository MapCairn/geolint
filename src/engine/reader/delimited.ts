// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { locatePointersIn, type Place } from "../locate.js";
import type {
  DocumentInfo,
  InputError,
  Reader,
  ReadResult,
  SourceFeature,
} from "../types.js";
import { parseSlice } from "./parseSlice.js";

const LINE_FEED = 0x0a;
const RECORD_SEPARATOR = 0x1e;
const TAB = 0x09;
const CARRIAGE_RETURN = 0x0d;
const SPACE = 0x20;
const BYTE_ORDER_MARK = [0xef, 0xbb, 0xbf];
const EMPTY = new Uint8Array(0);

/** What every input of these formats stands for: a feature collection with no members of its own. */
const DOCUMENT: DocumentInfo = {
  rootType: "FeatureCollection",
  members: {},
  hasFeatures: true,
  rootIsFeature: false,
  duplicateMembers: [],
};

/** What `done` resolves with. */
type Outcome = Awaited<ReadResult["done"]>;

/** A stretch of the input between two delimiters, with where it starts. */
interface Span {
  readonly bytes: Uint8Array;
  /** The byte offset of the first byte. */
  readonly offset: number;
}

/** A span with its place in the input: its text, which may be none, and where that text starts. */
interface Piece {
  /** The whole span, white space and any byte order mark included. */
  readonly raw: Uint8Array;
  /** Where the text starts and ends in `raw`; equal for a span that holds white space only. */
  readonly textStart: number;
  readonly textEnd: number;
  /** The text: the span from its first to its last character that is not white space. */
  readonly bytes: Uint8Array;
  /** The byte offset of the first character of the text in the input. */
  readonly offset: number;
  readonly line: number;
  /** In characters from 1; bytes are counted, which is exact for the white space and delimiter before the text. */
  readonly column: number;
  /** Whether it comes before the first delimiter. */
  readonly beforeFirstDelimiter: boolean;
}

/** How one format lays out its records, and how it words what it finds. */
export interface Layout {
  readonly format: string;
  /** The byte that ends a record (a line feed) or starts one (a record separator). */
  readonly delimiter: number;
  /** Names a record in an error, given the line it starts on. */
  readonly describe: (line: number) => string;
  /** The error for text before the first delimiter, or undefined when that is allowed. */
  readonly misplacedStart: (line: number) => string | undefined;
  /** Added to the error for an invalid first record: the usual sign that the format was chosen wrongly. */
  readonly firstRecordHint: string;
}

/** Cuts the input at every delimiter, keeping only the span being collected. */
async function* cut(
  chunks: AsyncIterable<Uint8Array>,
  delimiter: number,
): AsyncGenerator<Span> {
  let parts: Uint8Array[] = [];
  let offset = 0;
  let length = 0;
  const finish = (): Span => {
    const bytes = joined(parts);
    const span = { bytes, offset };
    offset += length + 1;
    parts = [];
    length = 0;
    return span;
  };
  for await (const chunk of chunks) {
    let from = 0;
    for (let at = chunk.indexOf(delimiter); at !== -1; ) {
      parts.push(chunk.subarray(from, at));
      length += at - from;
      yield finish();
      from = at + 1;
      at = chunk.indexOf(delimiter, from);
    }
    parts.push(chunk.subarray(from));
    length += chunk.length - from;
  }
  yield finish();
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  if (parts.length === 1) {
    return parts[0] as Uint8Array;
  }
  const bytes = new Uint8Array(
    parts.reduce((sum, part) => sum + part.length, 0),
  );
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

function isWhitespace(byte: number): boolean {
  return (
    byte === SPACE ||
    byte === TAB ||
    byte === CARRIAGE_RETURN ||
    byte === LINE_FEED
  );
}

function countLineFeeds(bytes: Uint8Array): number {
  let count = 0;
  for (let at = bytes.indexOf(LINE_FEED); at !== -1; ) {
    count += 1;
    at = bytes.indexOf(LINE_FEED, at + 1);
  }
  return count;
}

/** The start of the text of a span, in bytes, or undefined for a span of white space only. */
function textStart(bytes: Uint8Array): number | undefined {
  const index = bytes.findIndex((byte) => !isWhitespace(byte));
  return index === -1 ? undefined : index;
}

/** The end of the text of a span that has some: the index after its last byte that is not white space. */
function textEnd(bytes: Uint8Array): number {
  let end = bytes.length;
  while (end > 0 && isWhitespace(bytes[end - 1] as number)) {
    end -= 1;
  }
  return end;
}

/** How many bytes of a span are a byte order mark: only one at the very start of the input is. */
function byteOrderMarkLength(span: Span): number {
  const isMark =
    span.offset === 0 &&
    BYTE_ORDER_MARK.every((byte, index) => span.bytes[index] === byte);
  return isMark ? BYTE_ORDER_MARK.length : 0;
}

/**
 * Numbers the lines and gives every span, those that are white space only
 * included (their `bytes` are empty), so a caller can write the input back. A
 * record separator is taken to be the first character of its line, as the
 * format lays it out, so a record's column counts it.
 */
export async function* piecesOf(
  chunks: AsyncIterable<Uint8Array>,
  layout: Layout,
): AsyncGenerator<Piece> {
  const separatorWidth = layout.delimiter === LINE_FEED ? 0 : 1;
  const endsLine = layout.delimiter === LINE_FEED ? 1 : 0;
  let line = 1;
  let beforeFirstDelimiter = true;
  for await (const span of cut(chunks, layout.delimiter)) {
    const skipped = byteOrderMarkLength(span);
    const body = span.bytes.subarray(skipped);
    const start = textStart(body);
    const leadLength = start ?? 0;
    const lead = body.subarray(0, leadLength);
    const lastLineFeed = lead.lastIndexOf(LINE_FEED);
    const from = skipped + leadLength;
    yield {
      raw: span.bytes,
      textStart: from,
      textEnd: start === undefined ? from : skipped + textEnd(body),
      bytes: start === undefined ? EMPTY : body.subarray(start, textEnd(body)),
      offset: span.offset + from,
      line: line + countLineFeeds(lead),
      column:
        lastLineFeed === -1
          ? leadLength + 1 + separatorWidth
          : leadLength - lastLineFeed,
      beforeFirstDelimiter,
    };
    line += countLineFeeds(body) + endsLine;
    beforeFirstDelimiter = false;
  }
}

/**
 * Where pointers into a record are in the input: the places in the record's
 * text, moved by the line and column the text starts at.
 */
function locateInRecord(
  record: Piece,
): (pointers: ReadonlySet<string>) => Map<string, Place> {
  const start: Place = { line: record.line, column: record.column };
  return (pointers) => {
    const places = locatePointersIn(record.bytes, pointers);
    for (const [pointer, place] of places) {
      places.set(pointer, shifted(place, start));
    }
    return places;
  };
}

/** A place counted from the start of a text, as a place in the input the text starts at `origin` in. */
function shifted(place: Place, origin: Place): Place {
  return place.line === 1
    ? { line: origin.line, column: origin.column + place.column - 1 }
    : { line: origin.line + place.line - 1, column: place.column };
}

/** Parses each record and yields it as a feature, stopping at the first problem. */
async function* featuresOf(
  chunks: AsyncIterable<Uint8Array>,
  layout: Layout,
  fail: (error: InputError) => void,
): AsyncGenerator<SourceFeature> {
  let index = 0;
  for await (const record of piecesOf(chunks, layout)) {
    if (record.bytes.length === 0) {
      continue;
    }
    const misplaced = record.beforeFirstDelimiter
      ? layout.misplacedStart(record.line)
      : undefined;
    if (misplaced !== undefined) {
      fail({ message: misplaced, offset: record.offset });
      return;
    }
    const parsed = parseSlice(record.bytes, layout.describe(record.line));
    if (!parsed.ok) {
      const hint = index === 0 ? layout.firstRecordHint : "";
      fail({ message: `${parsed.message}${hint}`, offset: record.offset });
      return;
    }
    const featureIndex = index;
    index += 1;
    yield {
      index: featureIndex,
      value: parsed.value,
      toDocumentPointer: (relative) => `/features/${featureIndex}${relative}`,
      place: { line: record.line, column: record.column },
      locate: locateInRecord(record),
    };
  }
}

function readerFor(layout: Layout): Reader {
  return {
    format: layout.format,
    read(chunks) {
      let error: InputError | undefined;
      let settle!: (outcome: Outcome) => void;
      const done = new Promise<Outcome>((resolve) => {
        settle = resolve;
      });
      const stream = featuresOf(chunks, layout, (found) => {
        error = found;
      });
      const features = (async function* () {
        try {
          yield* stream;
        } finally {
          settle({ document: DOCUMENT, error });
        }
      })();
      return { features, done };
    },
  };
}

/** Newline-delimited GeoJSON: one value on each line. */
export const ndjsonLayout: Layout = {
  format: "ndjson",
  delimiter: LINE_FEED,
  describe: (line) => `line ${line}`,
  misplacedStart: () => undefined,
  firstRecordHint:
    " Newline-delimited GeoJSON holds one complete value on each line; a GeoJSON document that runs over several lines is not in that format.",
};

/** A GeoJSON text sequence (RFC 8142): records that each start with a record separator. */
export const sequenceLayout: Layout = {
  format: "geojson-seq",
  delimiter: RECORD_SEPARATOR,
  describe: (line) => `the record at line ${line}`,
  misplacedStart: (line) =>
    `A GeoJSON text sequence starts each record with a record separator (U+001E), and line ${line} does not.`,
  firstRecordHint:
    " Records of a GeoJSON text sequence start with a record separator (U+001E).",
};

/**
 * Reads newline-delimited GeoJSON: one value, usually a Feature, on each line.
 * Blank lines are skipped. A line that is not a Feature (a bare geometry, an
 * array) goes to the rules as it is, and `structure` reports it. Findings use
 * the pointers of the equivalent FeatureCollection (`/features/<n>/...`, where
 * n counts the values and not the lines) and carry the line and column of the
 * value they are about. A line that is not JSON ends the read with an input
 * error that names it. Memory follows the longest line.
 */
export const ndjsonReader: Reader = readerFor(ndjsonLayout);

/**
 * Reads a GeoJSON text sequence (RFC 8142): each record starts with a record
 * separator (U+001E) and may run over several lines. Everything else is as for
 * `ndjsonReader`. Text before the first separator is an input error.
 */
export const geoJsonSequenceReader: Reader = readerFor(sequenceLayout);
