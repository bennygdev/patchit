import assert from "node:assert/strict";
import { test } from "node:test";
import { capturedText } from "../../../test/fixtures/osv/captured.ts";
import { decodeStderr, MAX_NOT_PARSED, notParsedPaths, readExit127 } from "./stderr.ts";

const MISSING = "unable to fetch OSV database: no offline version of the OSV database is available";

test("the real 127 messages are read, ecosystems sorted and once each", async () => {
  const missing = await capturedText("offline-missing");
  assert.deepEqual(readExit127(missing.stderr), {
    kind: "offline_db_missing",
    ecosystems: ["Go", "crates.io", "npm"],
  });
  const download = await capturedText("offline-download-failed");
  assert.deepEqual(readExit127(download.stderr), {
    kind: "download_failed",
    ecosystems: ["crates.io"],
  });
  assert.deepEqual(readExit127((await capturedText("online-no-network")).stderr), {
    kind: "network",
  });
  assert.deepEqual(readExit127("failed to resolve path: nope"), { kind: "other" });
});

test("a file name can't pose as a database message unless it starts a line", () => {
  const planted = `Scanned /scan-root/could not load db for evil ecosystem: ${MISSING} file and found 0 packages`;
  assert.deepEqual(readExit127(planted), { kind: "other" });
  const ecosystem = `could not load db for ${"x".repeat(61)} ecosystem: ${MISSING}`;
  assert.deepEqual(readExit127(ecosystem), { kind: "other" });
});

test("stderr is decoded with control characters stripped", () => {
  const bytes = new TextEncoder().encode(`could not load db for npm ecosystem: ${MISSING}\r\n`);
  const text = decodeStderr(bytes);
  assert.ok(!text.includes("\r"));
  assert.deepEqual(readExit127(text), { kind: "offline_db_missing", ecosystems: ["npm"] });
});

test("lockfiles that didn't parse are found from the walk root, inside the scan root only", () => {
  const line = (path: string, plugin = "javascript/pnpmlock") =>
    `Error during extraction: (extracting as ${plugin}) ${path}: could not extract: yaml: bad`;
  const text = [
    "Starting filesystem walk for root: /",
    line("scan-root/b/pnpm-lock.yaml"),
    line("scan-root/a/pnpm-lock.yaml"),
    line("scan-root/a/pnpm-lock.yaml"),
    line("etc/pnpm-lock.yaml"),
    line("scan-root/../x/pnpm-lock.yaml"),
    line("scan-root/c.yaml", "vulnmatch/osvlocal"),
  ].join("\n");
  assert.deepEqual(notParsedPaths(text, "/scan-root", "linux"), [
    "a/pnpm-lock.yaml",
    "b/pnpm-lock.yaml",
  ]);
  assert.deepEqual(notParsedPaths(line("scan-root/a.yaml"), "/scan-root", "linux"), []);
  const many = Array.from({ length: MAX_NOT_PARSED + 10 }, (_, i) => line(`scan-root/${i}/x.lock`));
  const capped = notParsedPaths(
    ["Starting filesystem walk for root: /", ...many].join("\n"),
    "/scan-root",
    "linux",
  );
  assert.equal(capped.length, MAX_NOT_PARSED);
});
