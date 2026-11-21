// DESIGN.md §9.4: cleaning for every string from a repository, an advisory or the AI, and the
// escaping that stops such text from closing or opening one of the prompt's blocks

type Range = readonly [number, number];

const hex = (n: number): string => `\\u{${n.toString(16)}}`;
const charClass = (ranges: readonly Range[]): string =>
  ranges.map(([a, b]) => (a === b ? hex(a) : `${hex(a)}-${hex(b)}`)).join("");

// Named in §9.4 on top of \p{Cf}; Mongolian free variation selectors are stripped as well
const INVISIBLE: readonly Range[] = [
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x180b, 0x180f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x2069],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xe0000, 0xe007f],
  [0xe0100, 0xe01ef],
];
const CONTROLS: readonly Range[] = [
  [0x00, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x7f, 0x9f],
];

const LINE_BREAKS = new RegExp(`\\r\\n?|[${charClass([[0x2028, 0x2029]])}]`, "gu");
const INVISIBLE_RE = new RegExp(`[\\p{Cf}${charClass(INVISIBLE)}]`, "gu");
const CONTROL_RE = new RegExp(`[${charClass(CONTROLS)}]`, "gu");

const COMMENT_OPEN = "<!--";
const COMMENT_CLOSE = "-->";
const MAX_COMMENT_PASSES = 16;

function stripCompleteComments(text: string): string {
  const parts: string[] = [];
  let from = 0;
  for (;;) {
    const start = text.indexOf(COMMENT_OPEN, from);
    if (start < 0) break;
    const end = text.indexOf(COMMENT_CLOSE, start + COMMENT_OPEN.length);
    if (end < 0) break;
    parts.push(text.slice(from, start), "\n".repeat(newlinesIn(text, start, end)));
    from = end + COMMENT_CLOSE.length;
  }
  parts.push(text.slice(from));
  return parts.join("");
}

function newlinesIn(text: string, start: number, end: number): number {
  let n = 0;
  for (let i = text.indexOf("\n", start); i >= 0 && i < end; i = text.indexOf("\n", i + 1)) n++;
  return n;
}

// A removed comment leaves its line breaks, so excerpt lines keep their numbers. Removing one
// can join its neighbours into a new comment; any opening left over is escaped
function stripComments(text: string): string {
  let current = text;
  for (let pass = 0; pass < MAX_COMMENT_PASSES; pass++) {
    const next = stripCompleteComments(current);
    if (next === current) break;
    current = next;
  }
  return current.replaceAll(COMMENT_OPEN, "&lt;!--");
}

// §9.4 steps 1 to 4, in order. Idempotent, so text cleaned at scan time can be cleaned again
export function cleanText(text: string): string {
  const lines = text.replace(LINE_BREAKS, "\n");
  const visible = lines.replace(INVISIBLE_RE, "");
  return stripComments(visible).replace(CONTROL_RE, " ");
}

export function cleanLine(text: string): string {
  return cleanText(text).replace(/[\n\t]/g, " ");
}

// Excerpt lines: a line break inside one becomes a space, so line N stays line N and the
// redaction of a secret's lines can't be shifted onto its neighbours
export function cleanLines(lines: readonly string[]): string[] {
  const flat = lines.map((line) => line.replace(LINE_BREAKS, " ").replaceAll("\n", " "));
  return cleanText(flat.join("\n")).split("\n");
}

const BLOCK_NAMES = ["rules", "findings", "target", "steps", "checks", "report", "untrusted"];
const LONGEST_NAME = Math.max(...BLOCK_NAMES.map((n) => n.length));

// Look-alikes include every entry of Unicode's confusables.txt for <, / and \
const BRACKETS = new Set([
  0x3c, 0xab, 0x02c2, 0x1438, 0x2039, 0x2264, 0x2266, 0x226a, 0x226e, 0x227a, 0x22d6, 0x22d8,
  0x2329, 0x276c, 0x276e, 0x2770, 0x27e8, 0x27ea, 0x2991, 0x2993, 0x2995, 0x29fc, 0x2a7d, 0x2aa1,
  0x3008, 0x300a, 0xfe3d, 0xfe3f, 0xfe64, 0xff1c, 0x02f1, 0x16b2, 0x2d66, 0x3111, 0x1032d, 0x16aec,
  0x1d236,
]);
const SLASHES = new Set([
  0x2f, 0x5c, 0x2044, 0x2215, 0x2216, 0x2571, 0x2572, 0x27cb, 0x27cd, 0x29f5, 0x29f8, 0x29f9,
  0xfe68, 0xff0f, 0xff3c, 0x1735, 0x2041, 0x2cc6, 0x2cc7, 0x2f02, 0x2f03, 0x3033, 0x30ce, 0x31d2,
  0x31d3, 0x31d4, 0x4e36, 0x4e3f, 0xff89, 0x1d20f, 0x1d23a, 0x1d23b,
]);
// Not \s, but drawn as a blank
const BLANKS = new Set([0x2800, 0x1d159]);

// Cyrillic, Greek and Armenian letters that survive NFKC; i, l, 1 and | also read alike
const LOOK_ALIKES = new Map<string, string>(
  (
    [
      [0x0430, "a"],
      [0x0251, "a"],
      [0x03b1, "a"],
      [0x0441, "c"],
      [0x03f2, "c"],
      [0x0501, "d"],
      [0x0435, "e"],
      [0x03b5, "e"],
      [0x0261, "g"],
      [0x0581, "g"],
      [0x04bb, "h"],
      [0x0570, "h"],
      [0x0456, "i"],
      [0x0131, "i"],
      [0x03b9, "i"],
      [0x04cf, "l"],
      [0x03ba, "k"],
      [0x043a, "k"],
      [0x0578, "n"],
      [0x03b7, "n"],
      [0x043e, "o"],
      [0x03bf, "o"],
      [0x0585, "o"],
      [0x0440, "p"],
      [0x03c1, "p"],
      [0x0433, "r"],
      [0x0455, "s"],
      [0x03c4, "t"],
      [0x0442, "t"],
      [0x03c5, "u"],
      [0x057d, "u"],
    ] as const
  ).map(([cp, letter]) => [String.fromCodePoint(cp), letter]),
);
const SAME_SHAPE = new Map([
  ["i", "l"],
  ["1", "l"],
  ["|", "l"],
  ["0", "o"],
]);

const MARKS = /\p{M}/gu;
const MARK = /^\p{M}$/u;
const STAND_IN = /^[\p{L}\p{S}\p{P}]$/u;
const WORD_CHAR = /^[a-z0-9|]$/;
const ANY_LETTER = "*";
const isNonAscii = (c: string): boolean => (c.codePointAt(0) ?? 0) > 0x7f;

function shapeOf(ch: string): string {
  const base = LOOK_ALIKES.get(ch) ?? ch;
  return SAME_SHAPE.get(base) ?? base;
}

function fold(ch: string): string {
  const folded = ch.normalize("NFKC").toLowerCase().normalize("NFD").replace(MARKS, "");
  return [...folded].map(shapeOf).join("");
}

const NAME_SHAPES = BLOCK_NAMES.map((name) => [...name].map(shapeOf).join(""));

function isSpace(ch: string): boolean {
  return BLANKS.has(ch.codePointAt(0) ?? 0) || /^\s+$/u.test(ch.normalize("NFKC"));
}

function isSlash(ch: string): boolean {
  return [ch, ch.normalize("NFKC")].some((c) => SLASHES.has(c.codePointAt(0) ?? 0));
}

// Any run of spaces, marks and slashes may sit between the bracket and the name: `<\/rules>`
function skipJoiners(chars: readonly string[], from: number): number {
  let i = from;
  for (; i < chars.length; i++) {
    const ch = chars[i] ?? "";
    if (!isSpace(ch) && !isSlash(ch) && !MARK.test(ch)) break;
  }
  return i;
}

// A letter, symbol or punctuation that still isn't all ASCII after folding (`ʀ`, `ŀ`) matches any
// letter; ASCII punctuation never does, so `</rul-s>` stays as written
function fenceFollows(chars: readonly string[], from: number): boolean {
  let i = skipJoiners(chars, from);
  const word: string[] = [];
  for (; i < chars.length && word.length < LONGEST_NAME; i++) {
    const ch = chars[i] ?? "";
    const folded = [...fold(ch)];
    if (folded.every((c) => WORD_CHAR.test(c))) word.push(...folded);
    else if (STAND_IN.test(ch) && folded.some(isNonAscii)) word.push(ANY_LETTER);
    else break;
  }
  return NAME_SHAPES.some((name) =>
    [...name].every((c, k) => word[k] === c || word[k] === ANY_LETTER),
  );
}

export function escapeFences(text: string): string {
  const chars = [...text];
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] ?? "";
    const bracket = BRACKETS.has(ch.codePointAt(0) ?? 0);
    out += bracket && fenceFollows(chars, i + 1) ? "&lt;" : ch;
  }
  return out;
}

export function blockText(text: string): string {
  return escapeFences(cleanText(text));
}

export function blockLine(text: string): string {
  return escapeFences(cleanLine(text));
}

export function attribute(value: string): string {
  const entities = cleanText(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\n", "&#10;");
  return escapeFences(entities);
}
