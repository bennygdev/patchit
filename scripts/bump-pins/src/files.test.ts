import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type ObtainRequest, obtainFile } from "./files.ts";

const BYTES = Buffer.from("release asset bytes");
const SHA = createHash("sha256").update(BYTES).digest("hex");

async function withDirs(body: (dir: string, cache: string) => Promise<void>): Promise<void> {
  const base = await mkdtemp(join(tmpdir(), "bump-pins-files-"));
  try {
    const dir = join(base, "out");
    const cache = join(base, "cache");
    await mkdir(dir);
    await mkdir(cache);
    await body(dir, cache);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

const serve =
  (body: Buffer, headers: Record<string, string> = {}, status = 200): typeof fetch =>
  async () =>
    new Response(new Uint8Array(body), { status, headers });

const request = (dir: string, overrides: Partial<ObtainRequest> = {}): ObtainRequest => ({
  download: serve(BYTES),
  url: "https://github.com/o/r/releases/download/v1.0.0/tool.tar.gz",
  name: "tool.tar.gz",
  size: BYTES.length,
  expectedSha256: SHA,
  dir,
  cacheDirs: [],
  ...overrides,
});

test("downloads into the folder and returns its own SHA-256", async () => {
  await withDirs(async (dir) => {
    const got = await obtainFile(request(dir));
    assert.ok(got.ok);
    assert.equal(got.value.sha256, SHA);
    assert.equal(got.value.fromCache, false);
    assert.deepEqual(await readFile(got.value.path), BYTES);
  });
});

test("a cached copy is used only when its size and hash match", async () => {
  await withDirs(async (dir, cache) => {
    await writeFile(join(cache, "tool.tar.gz"), BYTES);
    const hit = await obtainFile(
      request(dir, { cacheDirs: [cache], download: serve(Buffer.from("x")) }),
    );
    assert.ok(hit.ok && hit.value.fromCache);
    await rm(hit.value.path);
    const tampered = Buffer.from(BYTES);
    tampered[0] = 0;
    await writeFile(join(cache, "tool.tar.gz"), tampered);
    const miss = await obtainFile(request(dir, { cacheDirs: [cache] }));
    assert.ok(miss.ok);
    assert.equal(miss.value.fromCache, false);
    assert.equal(miss.value.sha256, SHA);
  });
});

test("refuses a body that is longer, shorter or announced at another size", async () => {
  await withDirs(async (dir) => {
    const cases: [typeof fetch, string][] = [
      [serve(Buffer.concat([BYTES, Buffer.from("!")])), "local-hash"],
      [serve(BYTES.subarray(1)), "local-hash"],
      [serve(BYTES, { "content-length": "3" }), "local-hash"],
      [serve(BYTES, {}, 404), "download"],
      [async () => Promise.reject(new TypeError("offline")), "download"],
    ];
    for (const [download, check] of cases) {
      const got = await obtainFile(request(dir, { download }));
      assert.equal(got.ok ? "ok" : got.check, check);
      assert.deepEqual(await readdir(dir), []);
    }
  });
});

test("stops reading a long body as soon as it passes the listed size", async () => {
  await withDirs(async (dir) => {
    let cancelled = false;
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        if (sent++ < 4096) controller.enqueue(new Uint8Array(1024));
        else controller.close();
      },
      cancel: () => {
        cancelled = true;
      },
    });
    const download: typeof fetch = async () => new Response(endless, { status: 200 });
    const got = await obtainFile(request(dir, { download }));
    assert.equal(got.ok ? "ok" : got.check, "local-hash");
    assert.ok(cancelled);
  });
});

test("refuses an asset name that could leave the folder", async () => {
  await withDirs(async (dir) => {
    for (const name of ["../evil", "a/b", ".hidden", "C:x", ""]) {
      const got = await obtainFile(request(dir, { name }));
      assert.equal(got.ok ? "ok" : got.check, "assets", name);
    }
  });
});
