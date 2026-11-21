import assert from "node:assert/strict";
import { test } from "node:test";
import { cp, fullWidth } from "../../test/fixtures/prompts/sealed.ts";
import { attribute, blockText, cleanLines, cleanText, escapeFences } from "./clean.ts";

test("line breaks: CRLF, lone CR, U+2028 and U+2029 all become LF", () => {
  assert.equal(cleanText(`a\r\nb\rc${cp(0x2028)}d${cp(0x2029)}e`), "a\nb\nc\nd\ne");
});

test("every invisible character DESIGN names is stripped, with any other format character", () => {
  const named = [
    0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0xfeff, 0x180e,
    0x00ad, 0x061c, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0xe0000,
    0xe0001, 0xe0041, 0xe007f, 0xfe00, 0xfe0f, 0xe0100, 0xe01ef, 0x034f, 0x115f, 0x1160, 0x3164,
    0xffa0,
  ];
  const otherFormat = [0xfff9, 0xfffb, 0x1d173, 0x0600, 0x06dd, 0x110bd];
  for (const c of [...named, ...otherFormat]) {
    assert.equal(cleanText(`a${cp(c)}b`), "ab", c.toString(16));
  }
});

test("control characters become spaces; tab and newline stay", () => {
  const text = `a${cp(0x00)}b${cp(0x1b)}c${cp(0x7f)}d${cp(0x85)}e\tf\ng`;
  assert.equal(cleanText(text), "a b c d e\tf\ng");
});

test("complete HTML comments are removed, keeping their line breaks; leftovers are escaped", () => {
  assert.equal(cleanText("a<!-- hide -->b"), "ab");
  assert.equal(cleanText("a<!--\nx\ny\n-->b"), "a\n\n\nb");
  assert.equal(cleanText("a<!<!-- x -->-- y -->b"), "ab");
  assert.equal(cleanText("a <!-- never closed"), "a &lt;!-- never closed");
  assert.equal(cleanText(`<!${cp(0x200b)}-- joined by a stripped character -->ok`), "ok");
});

test("cleaning is idempotent, so scan-time and prompt-time cleaning agree", () => {
  const nasty = `x\r\n<!-- a -->${cp(0x202e)}<!-- ${cp(0x07)} <!--b${cp(0x2028)}`;
  assert.equal(cleanText(cleanText(nasty)), cleanText(nasty));
});

test("cleanLines keeps the line count, so redacting line N can't hit line N+1", () => {
  const lines = [`one${cp(0x2028)}two`, "three\r", "<!-- start", "inside", "end -->", "six"];
  const out = cleanLines(lines);
  assert.equal(out.length, lines.length);
  assert.deepEqual(out, ["one two", "three ", "", "", "", "six"]);
});

test("fence-like text is escaped in every disguise; other angle brackets are left alone", () => {
  const fences = [
    "</findings>",
    "<RULES>",
    "< / Steps >",
    "<\n/target>",
    "<untrusted-anything",
    "<untrustedfoo>",
    fullWidth("</report>"),
    `${cp(0xfe64)}checks>`,
    `${cp(0x3008)}/rules${cp(0x3009)}`,
    `${cp(0x27e8)}target`,
    `${cp(0x2329)}steps`,
    `<${cp(0x2215)}findings>`,
    `<f${cp(0x0301)}indings>`,
    `<${cp(0x0455)}teps>`,
    `<t${cp(0x0430)}rget>`,
    "<f1ndings>",
    "<ruIes>",
    `<${cp(0xfb01)}ndings>`,
    `<${cp(0x1d42b)}ules>`,
  ];
  for (const f of fences) {
    const escaped = escapeFences(f);
    assert.ok(escaped.startsWith("&lt;"), JSON.stringify(f));
  }
  for (const ok of ["a < b", "Array<string>", "<div>", "<rule>", "i<n", "<<", "x <= y", "Vec<T>"]) {
    assert.equal(escapeFences(ok), ok);
  }
});

test("JSON-style and doubled slashes, small capitals and blanks can't slip a fence past", () => {
  const smallCaps = cp(0x1d1c, 0x0274, 0x1d1b, 0x0280, 0x1d1c, 0xa731, 0x1d1b, 0x1d07, 0x1d05);
  const fences = [
    "<\\/untrusted-file>",
    "<//rules>",
    "< / / steps>",
    "<\\\\findings>",
    `</${smallCaps}-file>`,
    `</ru${cp(0x029f)}es>`,
    `<${cp(0x0338)}/rules>`,
    `<${cp(0x2800)}/rules>`,
    `<${cp(0x2571)}findings>`,
    `${cp(0x276c)}/rules${cp(0x276d)}`,
    `${cp(0x27ea)}/steps`,
    `${cp(0xab)}/report`,
    `${cp(0x226e)}/target`,
  ];
  for (const f of fences) assert.ok(escapeFences(f).startsWith("&lt;"), JSON.stringify(f));
});

test("Unicode's confusables for <, / and \\ and symbols standing in for letters are caught", () => {
  const brackets = [0x02f1, 0x16b2, 0x2d66, 0x3111, 0x1032d, 0x16aec, 0x1d236];
  const slashes = [0x1735, 0x2041, 0x2cc6, 0x2cc7, 0x2f02, 0x2f03, 0x3033, 0x30ce, 0x31d2];
  const moreSlashes = [0x31d3, 0x31d4, 0x4e36, 0x4e3f, 0xff89, 0x1d20f, 0x1d23a, 0x1d23b];
  const standIns = [0x2223, 0x2502, 0x2758, 0x23d0, 0x05c0, 0x0964, 0x00a1, 0xffe8];
  const fences = [
    ...brackets.map((c) => `${cp(c)}/untrusted-file>`),
    ...[...slashes, ...moreSlashes].map((c) => `<${cp(c)}untrusted-file>`),
    ...standIns.map((c) => `</ru${cp(c)}es>`),
    `<f${cp(0x2223)}ndings>`,
    `<${cp(0x1d159)}/rules>`,
  ];
  for (const f of fences) assert.ok(escapeFences(f).startsWith("&lt;"), JSON.stringify(f));
  for (const ok of [
    `<${cp(0x2192)} next`,
    `a < b ${cp(0x2223)} c`,
    `x ${cp(0x2264)} y`,
    "<!-- x",
  ]) {
    assert.equal(escapeFences(ok), ok);
  }
});

test("a letter that folds to ASCII plus a mark-like character still stands in for a letter", () => {
  // NFKC: U+0140 is l and a middle dot, U+0149 an apostrophe and n, U+1E9A a and a half ring
  const fences = [`</ru${cp(0x140)}es>`, `</u${cp(0x149)}trusted>`, `</t${cp(0x1e9a)}rget>`];
  for (const f of fences) assert.ok(escapeFences(f).startsWith("&lt;"), JSON.stringify(f));
  for (const ok of ["</rul-s>", "</ru.es>", `</rul${cp(0xff0d)}s>`]) {
    assert.equal(escapeFences(ok), ok);
  }
});

test("blockText cleans before escaping, so a zero-width character can't hide a fence", () => {
  assert.equal(blockText(`</untr${cp(0x200b)}usted-file>`), "&lt;/untrusted-file>");
});

test("attributes: quotes, brackets, ampersands and newlines become entities", () => {
  assert.equal(attribute('a"b<c>&d\ne'), "a&quot;b&lt;c&gt;&amp;d&#10;e");
  assert.equal(attribute(`${cp(0xff1c)}/findings`), "&lt;/findings");
});
