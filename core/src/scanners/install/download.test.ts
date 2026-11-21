import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
  type FakeServer,
  fetchVia,
  startFakeServer,
} from "../../../test/fixtures/install/fake-server.ts";
import { sha256 } from "../../../test/fixtures/install/test-pins.ts";
import { downloadVerified } from "./download.ts";

const BODY = Buffer.from("pinned release asset\n".repeat(4096));
let server: FakeServer;
let dir: string;
let n = 0;

before(async () => {
  server = await startFakeServer();
  dir = await mkdtemp(join(tmpdir(), "patchit-download-test-"));
});
after(async () => {
  await server.close();
  await rm(dir, { recursive: true, force: true });
});

async function download(route: Parameters<FakeServer["routes"]["set"]>[1], extra = {}) {
  const path = `/owner/tool/releases/download/v1.0.0/asset-${++n}`;
  server.routes.set(path, route);
  const dest = join(dir, `asset-${n}.part`);
  const result = await downloadVerified({
    fetch: fetchVia(server),
    url: `https://github.com${path}`,
    size: BODY.length,
    sha256: sha256(BODY),
    dest,
    ...extra,
  });
  return { result, dest, path };
}

test("downloads the pinned bytes into a new private file", async () => {
  const { result, dest, path } = await download({ body: BODY });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(await readFile(dest), BODY);
  if (process.platform !== "win32") assert.equal((await stat(dest)).mode & 0o777, 0o600);
  const request = server.requests.find((r) => r.path === path);
  assert.equal(request?.acceptEncoding, "identity");
});

test("refuses a body with the wrong hash", async () => {
  const wrong = Buffer.from(BODY);
  wrong[100] = 0x21;
  const { result } = await download({ body: wrong });
  assert.equal(result.ok ? "ok" : result.code, "hash_mismatch");
});

test("refuses truncated downloads, with or without a Content-Length", async () => {
  const cut = await download({ body: BODY, dropAfter: 1000 });
  assert.equal(cut.result.ok ? "ok" : cut.result.code, "truncated");
  const short = await download({ body: BODY.subarray(0, 1000), contentLength: null });
  assert.equal(short.result.ok ? "ok" : short.result.code, "truncated");
});

test("refuses a Content-Length other than the pinned size, or a longer body", async () => {
  const longer = await download({ body: Buffer.concat([BODY, Buffer.from("x")]) });
  assert.equal(longer.result.ok ? "ok" : longer.result.code, "size_mismatch");
  const shorter = await download({ body: BODY.subarray(1) });
  assert.equal(shorter.result.ok ? "ok" : shorter.result.code, "size_mismatch");
  const streamed = await download({ body: Buffer.concat([BODY, BODY]), contentLength: null });
  assert.equal(streamed.result.ok ? "ok" : streamed.result.code, "size_mismatch");
});

test("reports HTTP errors, timeouts and network failures", async () => {
  const missing = await download({ body: BODY, status: 404 });
  assert.equal(missing.result.ok ? "ok" : missing.result.code, "http_status");
  const stalled = await download({ body: BODY, headersOnly: true }, { timeoutMs: 300 });
  assert.equal(stalled.result.ok ? "ok" : stalled.result.code, "timeout");
  const refused = await downloadVerified({
    fetch: () => Promise.reject(new TypeError("fetch failed")),
    url: "https://github.com/owner/tool/releases/download/v1.0.0/asset",
    size: BODY.length,
    sha256: sha256(BODY),
    dest: join(dir, "refused.part"),
  });
  assert.equal(refused.ok ? "ok" : refused.code, "network");
});

test("never writes over an existing file", async () => {
  const dest = join(dir, "existing.part");
  await writeFile(dest, "already here");
  const path = "/owner/tool/releases/download/v1.0.0/existing";
  server.routes.set(path, { body: BODY });
  const result = await downloadVerified({
    fetch: fetchVia(server),
    url: `https://github.com${path}`,
    size: BODY.length,
    sha256: sha256(BODY),
    dest,
  });
  assert.equal(result.ok ? "ok" : result.code, "io");
  assert.equal(await readFile(dest, "utf8"), "already here");
});
