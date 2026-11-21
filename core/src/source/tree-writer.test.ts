import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { makeSandbox, type Sandbox } from "../../test/fixtures/source/sandbox.ts";
import { createTreeWriter } from "./tree-writer.ts";

let box: Sandbox;
beforeEach(async () => {
  box = await makeSandbox();
});
afterEach(async () => {
  await box.remove();
});

describe("the tree writer", () => {
  test("never overwrites, and reports what the file system says is already there", async () => {
    const writer = createTreeWriter(box.tmpRoot);
    const bytes = (text: string) => new TextEncoder().encode(text);
    assert.equal(await writer.writeFile(["a", "b.txt"], bytes("first")), "written");
    assert.equal(await writer.writeFile(["a", "b.txt"], bytes("second")), "clash");
    assert.equal(await readFile(path.join(box.tmpRoot, "a", "b.txt"), "utf8"), "first");
    assert.equal(await writer.writeFile(["a", "b.txt", "c"], bytes("under a file")), "clash");
    assert.equal(await writer.ensureDir(["a", "b.txt"]), "clash");
    assert.equal(await writer.writeFile(["a"], bytes("over a folder")), "clash");
  });

  test("refuses anything that resolves outside its root", async () => {
    const writer = createTreeWriter(box.tmpRoot);
    assert.equal(await writer.writeFile(["..", "escaped"], new Uint8Array()), "outside");
    assert.equal(await writer.ensureDir(["..", "..", "escaped"]), "outside");
    assert.equal((await writer.openFile([])).kind, "outside");
    assert.deepEqual(await box.list(), ["a", "a/b", "a/b/tmp"]);
  });
});
