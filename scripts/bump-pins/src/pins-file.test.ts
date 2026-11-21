import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { COMMITTED_PINS } from "../test/fixtures/harness.ts";
import { readPins, serializePins, writePins } from "./pins-file.ts";

test("writes the committed pins.json back byte for byte", async () => {
  const text = await readFile(COMMITTED_PINS, "utf8");
  const pins = await readPins(fileURLToPath(COMMITTED_PINS));
  assert.ok(pins.ok);
  assert.equal(serializePins(pins.value), text);
});

test("refuses to write pins that fail core's schema, and leaves the file alone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bump-pins-file-"));
  try {
    const path = join(dir, "pins.json");
    const text = await readFile(COMMITTED_PINS, "utf8");
    await writeFile(path, text);
    const pins = await readPins(path);
    assert.ok(pins.ok);
    const zizmor = pins.value.tools.zizmor;
    const loose = { ...zizmor, identity: { ...zizmor.identity, sourceRef: "refs/heads/main" } };
    const written = await writePins(path, {
      ...pins.value,
      tools: { ...pins.value.tools, zizmor: loose },
    });
    assert.equal(written.ok ? "" : written.check, "pins-file");
    assert.equal(await readFile(path, "utf8"), text);
    assert.deepEqual(await readdir(dir), ["pins.json"]);

    await writeFile(path, "{ not json");
    const broken = await readPins(path);
    assert.equal(broken.ok ? "" : broken.severity, "refused");
    const missing = await readPins(join(dir, "none.json"));
    assert.equal(missing.ok ? "" : missing.severity, "error");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
