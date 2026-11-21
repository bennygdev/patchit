import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CappedBuffer, stderrTail, stripControl } from "./output.ts";

describe("CappedBuffer", () => {
  test("keeps bytes up to the cap and says when the cap is crossed", () => {
    const buffer = new CappedBuffer(5);
    assert.equal(buffer.push(Buffer.from("abc")), true);
    assert.equal(buffer.push(Buffer.from("de")), true);
    assert.equal(buffer.push(Buffer.from("f")), false);
    assert.equal(buffer.push(Buffer.from("g")), false);
    assert.equal(buffer.bytes().toString(), "abcde");
  });

  test("cuts a chunk that crosses the cap", () => {
    const buffer = new CappedBuffer(4);
    assert.equal(buffer.push(Buffer.from("abcdef")), false);
    assert.equal(buffer.bytes().toString(), "abcd");
  });
});

describe("stderrTail", () => {
  test("keeps the last bytes, starting on a whole character", () => {
    const text = `${"x".repeat(10)}é${"y".repeat(5)}`;
    const bytes = Buffer.from(text, "utf8");
    assert.equal(stderrTail(bytes, 6), "yyyyy");
    assert.equal(stderrTail(bytes, 7), "éyyyyy");
    assert.equal(stderrTail(bytes), text);
    assert.equal(stderrTail(Buffer.from("\u001b[31mfailed\u001b[0m\r\n")), "failed\n");
  });

  test("strips terminal escapes and control characters, keeping tabs and newlines", () => {
    const rtlOverride = String.fromCodePoint(0x202e);
    const hostile = `\u001b[31mred\u001b[0m\r\n\u001b]0;title\u0007a\tb\u0000\u0085${rtlOverride}c\u001b]8;;x\u001b\\d`;
    assert.equal(stripControl(hostile), "red\na\tbcd");
  });
});
