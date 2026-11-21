import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCliArgs } from "./args.ts";

test("defaults to bumping every tool", () => {
  const parsed = parseCliArgs([]);
  assert.ok(parsed.ok);
  assert.equal(parsed.options.mode, "bump");
  assert.deepEqual(parsed.options.tools, ["osv-scanner", "betterleaks", "zizmor"]);
});

test("--check, repeated --tool and --cache", () => {
  const parsed = parseCliArgs([
    "--check",
    "--tool",
    "zizmor",
    "--tool=osv-scanner",
    "--cache",
    "a",
    "--cache",
    "b",
  ]);
  assert.ok(parsed.ok);
  assert.equal(parsed.options.mode, "check");
  assert.deepEqual(parsed.options.tools, ["osv-scanner", "zizmor"]);
  assert.deepEqual(parsed.options.cacheDirs, ["a", "b"]);
});

test("refuses unknown tools, flags and stray words", () => {
  for (const argv of [["--tool", "trivy"], ["--force"], ["zizmor"], ["--tool"]]) {
    assert.equal(parseCliArgs(argv).ok, false, argv.join(" "));
  }
});
