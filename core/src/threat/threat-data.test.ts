import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { doctor } from "../api/doctor.ts";
import { scanData } from "../api/scans.ts";
import { epssAtScan, kevAtScan } from "../findings/schema.ts";
import { EPSS_URL, KEV_URL } from "./limits.ts";
import {
  Clock,
  epssFixture,
  fakeFetch,
  kevFixture,
  offline,
  ok200,
  withTempDir,
} from "./test-fakes.ts";
import { createThreatData, type ThreatDeps } from "./threat-data.ts";

const HOUR = 60 * 60 * 1000;

function deps(dataDir: string, clock: Clock, kev = fakeFetch(), epss = fakeFetch()): ThreatDeps {
  return { dataDir, fetchKev: kev.fetch, fetchEpss: epss.fetch, now: clock.now };
}

async function seed(dataDir: string, clock: Clock): Promise<void> {
  const kev = fakeFetch(ok200(kevFixture(), { etag: '"k1"', "last-modified": "Fri, 20 Nov 2026" }));
  const epss = fakeFetch(ok200(epssFixture(), { etag: '"e1"' }));
  const report = await createThreatData(deps(dataDir, clock, kev, epss)).refresh();
  assert.deepEqual(report, { kev: "updated", epss: "updated" });
}

test("downloads both sources from their URLs and caches them", async () => {
  await withTempDir(async (dir) => {
    const clock = new Clock();
    const kev = fakeFetch(ok200(kevFixture(), { etag: '"k1"' }));
    const epss = fakeFetch(ok200(epssFixture()));
    const threat = createThreatData(deps(dir, clock, kev, epss));
    assert.deepEqual(await threat.refresh(), { kev: "updated", epss: "updated" });
    assert.equal(kev.calls[0]?.url, KEV_URL);
    assert.equal(epss.calls[0]?.url, EPSS_URL);
    assert.equal(threat.lookup().kev("cve-2021-44228")?.ransomware, true);
    const meta = JSON.parse(await readFile(join(dir, "cache/threat/epss.meta.json"), "utf8"));
    assert.deepEqual(meta, {
      schema: 1,
      fetchedAt: "2026-11-21T03:00:00.000Z",
      scoreDate: "2026-11-20",
      modelVersion: "v2026.06.15",
      etag: null,
      lastModified: null,
    });
    assert.deepEqual(threat.scanData(), {
      kev: { catalogVersion: "2026.11.20", fetchedAt: "2026-11-21T03:00:00.000Z" },
      epss: {
        scoreDate: "2026-11-20",
        modelVersion: "v2026.06.15",
        fetchedAt: "2026-11-21T03:00:00.000Z",
      },
    });
  });
});

test("what the threat data hands out fits the scan file's and the API's schemas", async () => {
  await withTempDir(async (dir) => {
    const clock = new Clock();
    await seed(dir, clock);
    const threat = createThreatData(deps(dir, clock));
    await threat.load();
    const used = threat.scanData();
    assert.ok(scanData.shape.kev.safeParse(used.kev).success);
    assert.ok(scanData.shape.epss.safeParse(used.epss).success);
    const { kev, epss } = threat.status();
    const doctorThreat = doctor.shape.threat.shape;
    const { ageMs: _kevAge, ...kevStatus } = kev;
    const { ageMs: _epssAge, ...epssStatus } = epss;
    assert.ok(doctorThreat.kev.safeParse(kevStatus).success);
    assert.ok(doctorThreat.epss.safeParse(epssStatus).success);
    const joined = threat.lookup().forIds(["CVE-2021-44228", "CVE-2026-12345"]);
    assert.ok(kevAtScan.safeParse(joined.kev).success);
    assert.ok(epssAtScan.safeParse(joined.epss).success);
  });
});

test("a fresh cache is used without a download", async () => {
  await withTempDir(async (dir) => {
    const clock = new Clock();
    await seed(dir, clock);
    clock.advanceHours(23);
    const threat = createThreatData(deps(dir, clock));
    assert.deepEqual(await threat.refresh(), { kev: "fresh", epss: "fresh" });
    await threat.refreshForScan();
    assert.equal(threat.lookup().epss("CVE-2026-12345")?.probability, 0.41);
    const status = threat.status();
    assert.equal(status.kev.state, "fresh");
    assert.equal(status.kev.ageMs, 23 * HOUR);
    assert.equal(status.epss.scoreDate, "2026-11-20");
  });
});

test("a stale cache is refreshed, with conditional headers, and a 304 renews it", async () => {
  await withTempDir(async (dir) => {
    const clock = new Clock();
    await seed(dir, clock);
    clock.advanceHours(25);
    const kev = fakeFetch(new Response(null, { status: 304 }));
    const epss = fakeFetch(ok200(epssFixture()));
    const threat = createThreatData(deps(dir, clock, kev, epss));
    await threat.load();
    assert.equal(threat.status().kev.state, "stale");
    assert.deepEqual(await threat.refresh(), { kev: "not_modified", epss: "updated" });
    assert.equal(kev.calls[0]?.headers.get("if-none-match"), '"k1"');
    assert.equal(kev.calls[0]?.headers.get("if-modified-since"), "Fri, 20 Nov 2026");
    assert.equal(epss.calls[0]?.headers.get("if-none-match"), '"e1"');
    assert.equal(threat.status().kev.state, "fresh");
    assert.equal(threat.status().kev.ageMs, 0);
    assert.equal(threat.lookup().kev("CVE-2026-12345")?.dateAdded, "2026-11-19");
  });
});

test("offline with a cache: the cache is used and its age reported", async () => {
  await withTempDir(async (dir) => {
    const clock = new Clock();
    await seed(dir, clock);
    clock.advanceHours(30);
    const threat = createThreatData(deps(dir, clock, fakeFetch(offline()), fakeFetch(offline())));
    assert.deepEqual(await threat.refresh(), { kev: "failed", epss: "failed" });
    assert.equal(threat.lookup().kev("CVE-2021-44228")?.dateAdded, "2021-12-10");
    const { kev } = threat.status();
    assert.equal(kev.state, "error");
    assert.equal(kev.ageMs, 30 * HOUR);
    assert.equal(kev.fetchedAt, "2026-11-21T03:00:00.000Z");
    assert.match(kev.error ?? "", /Couldn't download KEV.*previous data is kept/);
    assert.notEqual(threat.scanData().kev, null);
  });
});

test("offline with no cache: no ranking data, and nothing throws", async () => {
  await withTempDir(async (dir) => {
    const clock = new Clock();
    const threat = createThreatData(deps(dir, clock, fakeFetch(offline()), fakeFetch(offline())));
    await threat.load();
    assert.equal(threat.status().epss.state, "missing");
    await threat.refreshForScan();
    const lookup = threat.lookup();
    assert.deepEqual(lookup.available, { kev: false, epss: false });
    assert.deepEqual(lookup.forIds(["CVE-2021-44228"]), { kev: null, epss: null });
    assert.deepEqual(threat.scanData(), { kev: null, epss: null });
    assert.equal(threat.status().kev.fetchedAt, null);
    assert.equal(threat.status().kev.ageMs, null);
  });
});

test("before a scan, waits at most the given time for a slow refresh", async () => {
  await withTempDir(async (dir) => {
    const clock = new Clock();
    let release = (): void => undefined;
    const slow = () =>
      new Promise<Response>((resolve) => {
        release = () => resolve(ok200(kevFixture()));
      });
    const threat = createThreatData(
      deps(dir, clock, fakeFetch(slow), fakeFetch(ok200(epssFixture()))),
    );
    const started = Date.now();
    await threat.refreshForScan(50);
    assert.ok(Date.now() - started < 2000);
    assert.equal(threat.lookup().available.kev, false);
    const second = threat.refresh({ force: true });
    release();
    await second;
    assert.equal(threat.lookup().available.kev, true);
  });
});
