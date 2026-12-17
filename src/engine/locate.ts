// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

/** A place in a text: a line and a column, both counted from 1. */
export interface Place {
  readonly line: number;
  /** Unicode code points since the start of the line, from 1. */
  readonly column: number;
}

/** One pointer segment of the pointers being looked for, and where its value starts once seen. */
interface TrieNode {
  readonly children: Map<string, TrieNode>;
  /** Whether a pointer ends here, as opposed to passing through. */
  wanted: boolean;
  place: Place | undefined;
}

/** An object or array the scanner is inside. */
interface Frame {
  readonly isArray: boolean;
  /** The trie node of this container; undefined when no pointer goes below it. */
  readonly node: TrieNode | undefined;
  /** The index of the current element of an array. */
  index: number;
  /** The name of the current member of an object, when it was read. */
  key: string | undefined;
  /** Whether the next string in an object is a member name. */
  expectKey: boolean;
}

const LINE_FEED = 0x0a;
const TAB = 0x09;
const CARRIAGE_RETURN = 0x0d;
const SPACE = 0x20;
const QUOTE = 0x22;
const COMMA = 0x2c;
const COLON = 0x3a;
const OPEN_BRACKET = 0x5b;
const BACKSLASH = 0x5c;
const CLOSE_BRACKET = 0x5d;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
/** The mask and value that mark a UTF-8 continuation byte (`10xxxxxx`). */
const CONTINUATION_MASK = 0xc0;
const CONTINUATION_BITS = 0x80;
const BYTE_ORDER_MARK = [0xef, 0xbb, 0xbf];

function isWhitespace(byte: number): boolean {
  return (
    byte === SPACE ||
    byte === LINE_FEED ||
    byte === CARRIAGE_RETURN ||
    byte === TAB
  );
}

/** Whether a byte ends a number or a literal. */
function endsScalar(byte: number): boolean {
  return (
    isWhitespace(byte) ||
    byte === COMMA ||
    byte === CLOSE_BRACKET ||
    byte === CLOSE_BRACE
  );
}

function unescapeSegment(segment: string): string {
  return segment.replaceAll("~1", "/").replaceAll("~0", "~");
}

/** The segments of an RFC 6901 pointer, with `~1` and `~0` undone. */
function segmentsOf(pointer: string): string[] {
  return pointer === "" ? [] : pointer.slice(1).split("/").map(unescapeSegment);
}

function newNode(): TrieNode {
  return { children: new Map(), wanted: false, place: undefined };
}

/**
 * The pointers as a trie, how many nodes a pointer ends at, and for each pointer
 * the nodes on its path, from the root to where it ends.
 */
function buildTrie(pointers: ReadonlySet<string>): {
  root: TrieNode;
  wanted: number;
  paths: Map<string, TrieNode[]>;
} {
  const root = newNode();
  const ends = new Set<TrieNode>();
  const paths = new Map<string, TrieNode[]>();
  for (const pointer of pointers) {
    let node = root;
    const path = [root];
    for (const segment of segmentsOf(pointer)) {
      let child = node.children.get(segment);
      if (child === undefined) {
        child = newNode();
        node.children.set(segment, child);
      }
      node = child;
      path.push(node);
    }
    node.wanted = true;
    ends.add(node);
    paths.set(pointer, path);
  }
  return { root, wanted: ends.size, paths };
}

/**
 * Reads JSON a byte at a time and writes on the trie the place where each value
 * on a pointer's path starts. It does not validate the JSON. A subtree that no
 * pointer goes into is stepped over without reading its member names.
 */
class Scanner {
  private line = 1;
  private column = 1;
  private bomProgress = 0;
  private readonly stack: Frame[] = [];
  private rootStarted = false;

  private inString = false;
  private escaped = false;
  /** The bytes of the member name being read, quotes included, or undefined when it is not needed. */
  private keyBytes: number[] | undefined;
  private inScalar = false;
  private readonly decoder = new TextDecoder();

  /** How many wanted nodes have no place yet. */
  remaining: number;

  constructor(
    private readonly root: TrieNode,
    wanted: number,
  ) {
    this.remaining = wanted;
  }

  feed(chunk: Uint8Array): void {
    for (const byte of chunk) {
      if (this.bomProgress < BYTE_ORDER_MARK.length) {
        if (byte === BYTE_ORDER_MARK[this.bomProgress]) {
          this.bomProgress += 1;
          continue;
        }
        this.bomProgress = BYTE_ORDER_MARK.length;
      }
      this.step(byte);
      if (byte === LINE_FEED) {
        this.line += 1;
        this.column = 1;
      } else if ((byte & CONTINUATION_MASK) !== CONTINUATION_BITS) {
        this.column += 1;
      }
    }
  }

  private step(byte: number): void {
    if (this.inString) {
      this.stepString(byte);
      return;
    }
    if (this.inScalar) {
      if (!endsScalar(byte)) {
        return;
      }
      this.inScalar = false;
    }
    this.stepStructure(byte);
  }

  private stepString(byte: number): void {
    this.keyBytes?.push(byte);
    if (this.escaped) {
      this.escaped = false;
    } else if (byte === BACKSLASH) {
      this.escaped = true;
    } else if (byte === QUOTE) {
      this.inString = false;
      this.endKey();
    }
  }

  /** Reads the member name just ended, when it was kept. */
  private endKey(): void {
    const bytes = this.keyBytes;
    this.keyBytes = undefined;
    const frame = this.stack.at(-1);
    if (bytes === undefined || frame === undefined) {
      return;
    }
    try {
      frame.key = JSON.parse(this.decoder.decode(Uint8Array.from(bytes)));
    } catch {
      frame.key = undefined;
    }
  }

  private stepStructure(byte: number): void {
    const frame = this.stack.at(-1);
    switch (byte) {
      case OPEN_BRACE:
        this.enterContainer(false);
        return;
      case OPEN_BRACKET:
        this.enterContainer(true);
        return;
      case CLOSE_BRACE:
      case CLOSE_BRACKET:
        this.stack.pop();
        return;
      case COMMA:
        this.nextMember(frame);
        return;
      case COLON:
        if (frame !== undefined) {
          frame.expectKey = false;
        }
        return;
      case QUOTE:
        this.startString(frame);
        return;
      default:
        if (!isWhitespace(byte)) {
          this.beginValue();
          this.inScalar = true;
        }
    }
  }

  private nextMember(frame: Frame | undefined): void {
    if (frame === undefined) {
      return;
    }
    if (frame.isArray) {
      frame.index += 1;
    } else {
      frame.expectKey = true;
      frame.key = undefined;
    }
  }

  private startString(frame: Frame | undefined): void {
    this.inString = true;
    this.escaped = false;
    if (frame !== undefined && !frame.isArray && frame.expectKey) {
      // A name matters only where a pointer goes below this object.
      this.keyBytes = frame.node === undefined ? undefined : [QUOTE];
      return;
    }
    this.beginValue();
  }

  private enterContainer(isArray: boolean): void {
    const node = this.beginValue();
    this.stack.push({
      isArray,
      node: node !== undefined && node.children.size > 0 ? node : undefined,
      index: 0,
      key: undefined,
      expectKey: !isArray,
    });
  }

  /**
   * Notes the place of the value that starts at the current byte, when a
   * pointer goes through it, and gives its trie node. The first place a node
   * gets is kept.
   */
  private beginValue(): TrieNode | undefined {
    const node = this.nodeForValue();
    if (node !== undefined && node.place === undefined) {
      node.place = { line: this.line, column: this.column };
      if (node.wanted) {
        this.remaining -= 1;
      }
    }
    return node;
  }

  private nodeForValue(): TrieNode | undefined {
    const frame = this.stack.at(-1);
    if (frame === undefined) {
      if (this.rootStarted) {
        return undefined;
      }
      this.rootStarted = true;
      return this.root;
    }
    if (frame.node === undefined) {
      return undefined;
    }
    const name = frame.isArray ? String(frame.index) : frame.key;
    return name === undefined ? undefined : frame.node.children.get(name);
  }
}

/** The place of the nearest value on a pointer's path that was found. */
function resolve(path: readonly TrieNode[]): Place | undefined {
  let best: Place | undefined;
  for (const node of path) {
    best = node.place ?? best;
  }
  return best;
}

/** The places found for the pointers, once the scanner has been fed what there is to read. */
function placesOf(paths: ReadonlyMap<string, TrieNode[]>): Map<string, Place> {
  const found = new Map<string, Place>();
  for (const [pointer, path] of paths) {
    const place = resolve(path);
    if (place !== undefined) {
      found.set(pointer, place);
    }
  }
  return found;
}

/**
 * Finds where in a JSON text each of the RFC 6901 pointers points: the line and
 * column of the first byte of the value, counting lines by `\n` and columns in
 * Unicode code points. A pointer to a member or element that is not there gets
 * the place of the nearest value above it that is; one in an empty input gets
 * nothing. When a name is repeated in an object the first one is used, so the
 * answer does not depend on how the input is split into chunks. The input is
 * read as a stream and the scan ends as soon as every pointer has a place, so
 * memory follows the number of pointers, not the size of the text. The text is
 * not checked: invalid JSON gives what could be found before it went wrong.
 */
export async function locatePointers(
  chunks: AsyncIterable<Uint8Array>,
  pointers: ReadonlySet<string>,
): Promise<Map<string, Place>> {
  const { root, wanted, paths } = buildTrie(pointers);
  const scanner = new Scanner(root, wanted);
  if (wanted > 0) {
    for await (const chunk of chunks) {
      scanner.feed(chunk);
      if (scanner.remaining === 0) {
        break;
      }
    }
  }
  return placesOf(paths);
}

/** `locatePointers` for a text already in memory, with no stream to await. */
export function locatePointersIn(
  bytes: Uint8Array,
  pointers: ReadonlySet<string>,
): Map<string, Place> {
  const { root, wanted, paths } = buildTrie(pointers);
  if (wanted > 0) {
    new Scanner(root, wanted).feed(bytes);
  }
  return placesOf(paths);
}
