import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createPathClaims } from "./claims.ts";
import { checkPath, foldCase, isWindowsUnsafe, refusalOf, utf8Length } from "./rules.ts";
import { DEFAULT_SKIP_LIST, inSkippedFolder } from "./skip-list.ts";

const limits = { maxDepth: 64, maxPathBytes: 1024 };

describe("path rules: refused", () => {
  const cases: [string, string][] = [
    ["", "empty"],
    ["a\ud800", "invalid_unicode"],
    ["a\u0000", "control_char"],
    ["a\nb", "control_char"],
    ["a\u007f", "control_char"],
    ["a\u0085", "control_char"],
    ["a\\b", "backslash"],
    ["/abs", "absolute"],
    ["//server/share", "absolute"],
    ["C:/x", "drive_letter"],
    ["z:", "drive_letter"],
    ["a//b", "empty_segment"],
    ["a/", "empty_segment"],
    ["..", "dot_segment"],
    ["a/../b", "dot_segment"],
    ["a/.", "dot_segment"],
  ];
  for (const [path, refusal] of cases) {
    test(JSON.stringify(path), () => {
      assert.deepEqual(checkPath(path, limits), { kind: "refuse", refusal });
      assert.equal(refusalOf(path), refusal);
    });
  }

  test("refusals are judged after NFC, so no look-alike slips through", () => {
    // U+2024 ONE DOT LEADER and U+FF0E stay themselves under NFC; they are ordinary names
    assert.equal(checkPath("\u2024\u2024/x", limits).kind, "ok");
    assert.equal(checkPath("\uff0e\uff0e/x", limits).kind, "ok");
  });
});

describe("path rules: skipped", () => {
  test("too deep, too long, or a name over 255 bytes", () => {
    const deep = Array.from({ length: 65 }, () => "d").join("/");
    assert.equal(checkPath(deep, limits).kind, "skip");
    assert.equal(checkPath(deep.slice(2), limits).kind, "ok");
    assert.equal(checkPath("x".repeat(1025), { maxDepth: 64, maxPathBytes: 1024 }).kind, "skip");
    assert.equal(checkPath("é".repeat(128), limits).kind, "skip");
    assert.equal(checkPath("é".repeat(127), limits).kind, "ok");
  });

  test("names Windows can't create", () => {
    const unsafe = [
      "CON",
      "con",
      "Nul.txt",
      "aux.tar.gz",
      "COM0",
      "com9.c",
      "LPT\u00b3",
      "prn .x",
      "a.",
      "a ",
      "a:b",
      "a*",
      'a"',
      "a<",
      "a>",
      "a|",
      "a?",
    ];
    for (const name of unsafe) assert.ok(isWindowsUnsafe(name), name);
    const fine = ["CONSOLE", "con-x", "xcon", "COM10", "LPT", ".con", "a.b", "a b"];
    for (const name of fine) assert.ok(!isWindowsUnsafe(name), name);
    assert.deepEqual(checkPath("src/aux.c", limits), {
      kind: "skip",
      reason: "reserved_name",
      path: "src/aux.c",
      segments: ["src", "aux.c"],
    });
  });

  test("NFC is what's returned and measured", () => {
    const result = checkPath("cafe\u0301/x", limits);
    assert.deepEqual(result, { kind: "ok", path: "caf\u00e9/x", segments: ["caf\u00e9", "x"] });
    assert.equal(utf8Length("caf\u00e9"), 5);
    assert.equal(utf8Length("\u{1f600}"), 4);
  });
});

describe("case clashes", () => {
  test("folding covers the cases NTFS and APFS treat as one name", () => {
    assert.equal(foldCase("README.md"), foldCase("readme.md"));
    assert.equal(foldCase("\u03c3"), foldCase("\u03c2"));
    assert.equal(foldCase("\u212a"), foldCase("k"));
  });

  test("the first spelling wins; files and folders can't share a name", () => {
    const claims = createPathClaims();
    assert.ok(claims.claim(["Src", "a.ts"], "file"));
    assert.ok(!claims.claim(["src", "b.ts"], "file"));
    assert.ok(claims.claim(["Src", "b.ts"], "file"));
    assert.ok(claims.claim(["Src"], "dir"));
    assert.ok(!claims.claim(["Src", "a.ts"], "file"));
    assert.ok(!claims.claim(["Src", "a.ts", "c"], "file"));
    assert.ok(!claims.claim(["Src"], "file"));
    // A refused claim registers nothing, so its folders stay free
    assert.ok(!claims.claim(["SRC", "new", "x"], "file"));
    assert.ok(claims.claim(["new", "x"], "file"));
  });
});

describe("the default skip list", () => {
  test("matches whole folder names at any depth, not file names", () => {
    assert.deepEqual(
      [...DEFAULT_SKIP_LIST],
      ["node_modules", ".git", "target", "dist", "build", "vendor", ".venv"],
    );
    assert.ok(inSkippedFolder(["node_modules", "x.js"], false));
    assert.ok(inSkippedFolder(["a", "b", ".git", "config"], false));
    assert.ok(inSkippedFolder(["a", "dist"], true));
    assert.ok(!inSkippedFolder(["a", "dist"], false));
    assert.ok(!inSkippedFolder(["distribution", "x"], false));
    assert.ok(!inSkippedFolder(["Dist", "x"], false));
  });
});
