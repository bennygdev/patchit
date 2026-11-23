import assert from "node:assert/strict";
import { readdir, readFile, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { nodeAtomicFs } from "../fs/atomic-write.ts";
import {
  Clock,
  epssFixture,
  fakeFetch,
  kevFixture,
  ok200,
  stampCache,
  withTempDir,
} from "./test-fakes.ts";
import { createThreatData, type ThreatDeps } from "./threat-data.ts";

type Fake = ReturnType<typeof fakeFetch>;

function deps(dataDir: string, clock: Clock, kev: Fake, epss: Fake): ThreatDeps {
  return { dataDir, fetchKev: kev.fetch, fetchEpss: epss.fetch, now: clock.now };
}

async function seeded(run: (dir: string, clock: Clock) => Promise<void>): Promise<void> {
  await withTempDir(async (dir) => {
    const clock = new Clock();
    const first = createThreatData(
      deps(dir, clock, fakeFetch(ok200(kevFixture())), fakeFetch(ok200(epssFixture()))),
    );
    await first.refresh();
    await stampCache(dir, clock.ms);
    clock.advanceHours(25);
    await run(dir, clock);
  });
}

const threatFile = (dir: string, name: string): string => join(dir, "cache", "threat", name);

test("a missing meta file falls back to the cache file's mtime", async () => {
  await seeded(async (dir, clock) => {
    await unlink(threatFile(dir, "kev.meta.json"));
    const twoHoursAgo = new Date(clock.ms - 2 * 60 * 60 * 1000);
    await utimes(threatFile(dir, "kev.json"), twoHoursAgo, twoHoursAgo);
    const threat = createThreatData(deps(dir, clock, fakeFetch(), fakeFetch()));
    await threat.load();
    assert.equal(threat.status().kev.state, "fresh");
    assert.equal(threat.status().kev.fetchedAt, twoHoursAgo.toISOString());
    assert.equal(threat.status().epss.state, "stale");
    assert.deepEqual(threat.corruptFiles(), []);
  });
});

test("a corrupt download keeps the old cache and reports why", async () => {
  const bad: [string, Response, Response][] = [
    ["bad JSON", ok200("{ not json"), ok200(epssFixture())],
    ["wrong schema", ok200(JSON.stringify({ vulnerabilities: "none" })), ok200(epssFixture())],
    ["bad gzip", ok200(kevFixture()), ok200("plain text, not gzip")],
    ["bad CSV", ok200(kevFixture()), ok200(gzipSync("cve;epss\nCVE-1;x\n"))],
    ["an error status", new Response("busy", { status: 503 }), ok200(epssFixture())],
  ];
  for (const [label, kevAnswer, epssAnswer] of bad) {
    await seeded(async (dir, clock) => {
      const before = await readFile(threatFile(dir, "kev.json"));
      const beforeEpss = await readFile(threatFile(dir, "epss.csv.gz"));
      const threat = createThreatData(
        deps(dir, clock, fakeFetch(kevAnswer), fakeFetch(epssAnswer)),
      );
      const report = await threat.refresh();
      assert.ok(report.kev === "failed" || report.epss === "failed", label);
      const status = threat.status();
      const failed = report.kev === "failed" ? status.kev : status.epss;
      assert.equal(failed.state, "error", label);
      assert.match(failed.error ?? "", /previous data is kept/, label);
      assert.deepEqual(await readFile(threatFile(dir, "kev.json")), before, label);
      assert.deepEqual(await readFile(threatFile(dir, "epss.csv.gz")), beforeEpss, label);
      assert.equal(threat.lookup().kev("CVE-2021-44228")?.ransomware, true, label);
      assert.equal(threat.lookup().epss("CVE-2026-12345")?.probability, 0.41, label);
    });
  }
});

test("an oversized download is cut off and refused", async () => {
  await seeded(async (dir, clock) => {
    const huge = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(64 * 1024).fill(0x20));
      },
    });
    const declared = ok200(kevFixture(), { "content-length": String(10 * 1024 * 1024) });
    const threat = createThreatData({
      ...deps(dir, clock, fakeFetch(declared), fakeFetch(new Response(huge, { status: 200 }))),
      limits: { kevMaxBytes: 1024 * 1024, epssMaxGzipBytes: 1024 * 1024 },
    });
    assert.deepEqual(await threat.refresh(), { kev: "failed", epss: "failed" });
    assert.match(threat.status().epss.error ?? "", /cap/);
    assert.equal(threat.lookup().available.epss, true);
  });
});

test("a corrupt cache file is reported, then moved aside before the next write", async () => {
  await seeded(async (dir, clock) => {
    await writeFile(threatFile(dir, "kev.json"), "{ truncated");
    await writeFile(threatFile(dir, "epss.meta.json"), "[]");
    const threat = createThreatData(
      deps(dir, clock, fakeFetch(ok200(kevFixture())), fakeFetch(ok200(epssFixture()))),
    );
    await threat.load();
    assert.equal(threat.status().kev.state, "error");
    assert.equal(threat.lookup().available.kev, false);
    assert.equal(threat.lookup().available.epss, true);
    const paths = threat.corruptFiles().map((file) => file.path);
    assert.deepEqual(paths.sort(), ["cache/threat/epss.meta.json", "cache/threat/kev.json"]);
    assert.deepEqual(await threat.refresh(), { kev: "updated", epss: "updated" });
    assert.equal(threat.status().kev.state, "fresh");
    const kevFile = threat.corruptFiles().find((file) => file.path.endsWith("kev.json"));
    assert.equal(kevFile?.movedTo, "cache/threat/kev.json.corrupt-20261122T040000Z");
    const names = await readdir(join(dir, "cache", "threat"));
    assert.ok(names.includes("kev.json.corrupt-20261122T040000Z"));
    const moved = await readFile(threatFile(dir, "kev.json.corrupt-20261122T040000Z"), "utf8");
    assert.equal(moved, "{ truncated");
  });
});

test("a crash while saving a download leaves the old files in place", async () => {
  await seeded(async (dir, clock) => {
    const before = await readFile(threatFile(dir, "kev.json"));
    const newer = JSON.parse(new TextDecoder().decode(kevFixture()));
    newer.catalogVersion = "2026.11.21";
    const threat = createThreatData({
      ...deps(dir, clock, fakeFetch(ok200(JSON.stringify(newer))), fakeFetch(ok200(epssFixture()))),
      fs: {
        ...nodeAtomicFs,
        rename: async () => {
          throw Object.assign(new Error("EIO: power lost"), { code: "EIO" });
        },
      },
    });
    const report = await threat.refresh();
    assert.equal(report.kev, "failed");
    assert.match(threat.status().kev.error ?? "", /Couldn't save the KEV cache/);
    assert.equal(threat.status().kev.catalogVersion, "2026.11.20");
    assert.deepEqual(await readFile(threatFile(dir, "kev.json")), before);
    const leftovers = (await readdir(join(dir, "cache", "threat"))).filter((n) =>
      n.endsWith(".tmp"),
    );
    assert.deepEqual(leftovers, []);
  });
});

test("temp files left by a crash are removed at start-up", async () => {
  await seeded(async (dir, clock) => {
    await writeFile(threatFile(dir, "kev.json.0123456789ab.tmp"), "half");
    await writeFile(threatFile(dir, "notes.txt.0123456789ab.tmp"), "not ours");
    const threat = createThreatData(deps(dir, clock, fakeFetch(), fakeFetch()));
    await threat.load();
    const names = await readdir(join(dir, "cache", "threat"));
    assert.ok(!names.includes("kev.json.0123456789ab.tmp"));
    assert.ok(names.includes("notes.txt.0123456789ab.tmp"));
    assert.equal(threat.status().kev.state, "stale");
  });
});
