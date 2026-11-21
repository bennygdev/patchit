import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadPins, TOOL_NAMES } from "./install/pins.ts";

const RULE = "-".repeat(72);
const KIND: Readonly<Record<string, RegExp>> = {
  "osv-scanner": /^\s*Apache License\n\s*Version 2\.0, January 2004/,
  betterleaks: /^MIT License\n/,
  zizmor: /^The MIT License \(MIT\)\n/,
};

// DESIGN.md §18.4: the image ships each scanner's licence, taken at exactly the pinned tag
test("each pinned scanner has its licence from the pinned tag, so a pin bump must refresh it", async () => {
  const pins = await loadPins();
  for (const tool of TOOL_NAMES) {
    const { repo, version } = pins.tools[tool];
    const text = await readFile(new URL(`./licences/${tool}.txt`, import.meta.url), "utf8");
    const [source, blob, rule, ...body] = text.split("\n");
    const url = `https://github.com/${repo}/blob/${version}/LICENSE`;
    assert.equal(source, `${tool} ${version}: LICENSE from ${url}`);
    assert.match(blob ?? "", /^\(git blob [0-9a-f]{40}\), reproduced unchanged below the line\.$/);
    assert.equal(rule, RULE);
    assert.match(body.join("\n"), KIND[tool] ?? /^$/, tool);
    assert.ok(!text.includes("\r"), `${tool}: no CR bytes`);
  }
});
