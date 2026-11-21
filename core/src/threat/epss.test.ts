import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { parseEpss } from "./epss.ts";
import { DEFAULT_LIMITS, type ThreatLimits } from "./limits.ts";
import { epssFixture } from "./test-fakes.ts";

const FIRST = "#model_version:v2026.06.15,score_date:2026-11-20T12:03:05Z";
const HEADER = "cve,epss,percentile";
const gz = (...lines: string[]): Uint8Array => gzipSync(lines.join("\n"));

async function refused(bytes: Uint8Array, limits: ThreatLimits = DEFAULT_LIMITS): Promise<string> {
  const result = await parseEpss(bytes, limits);
  assert.ok(!result.ok, "expected the file to be refused");
  return result.error;
}

test("reads the model, score date and every row, exponents included", async () => {
  const result = await parseEpss(epssFixture(), DEFAULT_LIMITS);
  assert.ok(result.ok);
  assert.equal(result.value.modelVersion, "v2026.06.15");
  assert.equal(result.value.scoreDate, "2026-11-20");
  assert.equal(result.value.size, 5);
  assert.deepEqual(result.value.get("CVE-2026-12345"), {
    probability: 0.41,
    percentile: 0.97,
    scoreDate: "2026-11-20",
  });
  assert.equal(result.value.get("CVE-2026-96293")?.percentile, 9e-5);
  assert.equal(result.value.get("CVE-1999-0001"), null);
});

test("keeps the score time's UTC date", async () => {
  const first = "#model_version:v1,score_date:2026-11-20T01:00:00+08:00";
  const result = await parseEpss(gz(first, HEADER, "CVE-2026-0001,0.5,0.9"), DEFAULT_LIMITS);
  assert.ok(result.ok);
  assert.equal(result.value.scoreDate, "2026-11-19");
  assert.equal(result.value.get("CVE-2026-0001")?.scoreDate, "2026-11-19");
});

test("accepts CRLF line endings", async () => {
  const result = await parseEpss(
    gz(`${FIRST}\r`, `${HEADER}\r`, "CVE-2026-0001,0.5,0.9\r"),
    DEFAULT_LIMITS,
  );
  assert.ok(result.ok);
  assert.equal(result.value.get("CVE-2026-0001")?.probability, 0.5);
});

test("refuses bytes that aren't gzip, or a cut-off gzip", async () => {
  assert.match(await refused(new TextEncoder().encode(`${FIRST}\n${HEADER}\n`)), /gzip/);
  const whole = epssFixture();
  assert.match(await refused(whole.subarray(0, whole.byteLength - 12)), /gzip/);
});

test("refuses CSV in the wrong shape", async () => {
  const cases = [
    gz(HEADER, "CVE-2026-0001,0.5,0.9"),
    gz(FIRST, "cve,score", "CVE-2026-0001,0.5"),
    gz(FIRST, HEADER, "CVE-2026-0001,1.5,0.9"),
    gz(FIRST, HEADER, "CVE-2026-0001,-0.1,0.9"),
    gz(FIRST, HEADER, "CVE-2026-0001,0.5"),
    gz(FIRST, HEADER, "GHSA-xxxx,0.5,0.9"),
    gz(FIRST, HEADER, "CVE-2026-0001,NaN,0.9"),
    gz(FIRST, HEADER, "CVE-2026-0001,0x1,0.9"),
    gz("#model_version:v1,score_date:yesterday", HEADER, "CVE-2026-0001,0.5,0.9"),
    gz(FIRST, HEADER),
    gz(""),
    gzipSync(Buffer.from([0x23, 0xff, 0xfe, 0x0a])),
  ];
  for (const bytes of cases) await refused(bytes);
});

test("stops at the gzipped, unpacked, row and line caps", async () => {
  const fixture = epssFixture();
  assert.match(
    await refused(fixture, { ...DEFAULT_LIMITS, epssMaxGzipBytes: fixture.byteLength - 1 }),
    /cap/,
  );
  const rows = Array.from({ length: 50_000 }, (_, i) => `CVE-2026-${10000 + i},0.5,0.5`);
  const bomb = gz(FIRST, HEADER, ...rows);
  assert.ok(bomb.byteLength < 400_000);
  assert.match(await refused(bomb, { ...DEFAULT_LIMITS, epssMaxUnpackedBytes: 64 * 1024 }), /cap/);
  assert.match(await refused(bomb, { ...DEFAULT_LIMITS, epssMaxRows: 1000 }), /rows/);
  const longLine = gzipSync(`${FIRST}\n${HEADER}\n${"9".repeat(1_000_000)}`);
  assert.match(await refused(longLine), /line/);
});
