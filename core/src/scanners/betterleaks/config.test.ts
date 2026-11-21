import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { betterleaksConfig, regexLiteral, skipListRegex } from "./config.ts";

// The paths regex as Betterleaks would compile it: \x{…} written the way JavaScript reads it
function compiled(source: string): RegExp {
  const js = source.replace(/\\x\{([0-9a-f]+)\}/g, "\\u{$1}");
  const insensitive = js.startsWith("^(?i:");
  const body = insensitive ? `^(?:${js.slice(5)}` : js;
  return new RegExp(body, insensitive ? "iu" : "u");
}

describe("betterleaksConfig", () => {
  test("copies extend the built-in rules and add nothing", () => {
    const text = betterleaksConfig({ kind: "plain" }, "linux");
    assert.match(text, /^\[extend\]\nuseDefault = true$/m);
    assert.doesNotMatch(text, /allowlist|prefilter|filter|path/i);
  });

  test("local folders add one skip-list allowlist, after the extend table", () => {
    const text = betterleaksConfig({ kind: "local", target: "/src/app" }, "linux");
    const lines = text.split("\n");
    assert.ok(lines.indexOf("[[allowlists]]") > lines.indexOf("useDefault = true"));
    assert.equal(text.match(/^paths = /gm)?.length, 1);
  });
});

describe("skipListRegex", () => {
  test("is anchored at the target, so a parent named build skips nothing", () => {
    const re = compiled(skipListRegex("/home/me/build/app", "linux"));
    assert.equal(re.test("/home/me/build/app/src/index.js"), false);
    assert.equal(re.test("/home/me/build/app/dist/bundle.js"), true);
    assert.equal(re.test("/home/me/build/app/packages/web/node_modules/x/y.js"), true);
    assert.equal(re.test("/home/me/build/app/.git/config"), true);
    assert.equal(re.test("/home/me/build/app/notbuild/a.js"), false);
    assert.equal(re.test("/home/me/build/app/build.js"), false);
    assert.equal(re.test("/home/me/other/dist/bundle.js"), false);
  });

  test("on Windows, matches Betterleaks' forward slashes, in any case of the root", () => {
    const re = compiled(skipListRegex("C:\\Users\\Me\\Code\\", "win32"));
    assert.equal(re.test("C:/Users/Me/Code/vendor/lib.js"), true);
    assert.equal(re.test("c:/users/me/code/target/x"), true);
    assert.equal(re.test("C:/Users/Me/Code/src/lib.js"), false);
  });

  test("escapes every character that could end the TOML string or the expression", () => {
    const hostile = "/tmp/a'''b`c\"d\\e]f) || true #\n";
    const source = skipListRegex(hostile, "linux");
    assert.match(source, /^[A-Za-z0-9^$|()?:*/\\{}[\]+.-]+$/);
    assert.equal(source.includes("'"), false);
    assert.equal(source.includes("`"), false);
    assert.equal(compiled(source).test(`${hostile}/dist/x`), true);
  });

  test("regexLiteral keeps letters and digits only", () => {
    assert.equal(regexLiteral("a.b-1"), "a\\x{2e}b\\x{2d}1");
    assert.equal(regexLiteral("é"), "\\x{e9}");
  });
});
