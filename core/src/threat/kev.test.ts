import assert from "node:assert/strict";
import { test } from "node:test";
import { parseKev } from "./kev.ts";
import { DEFAULT_LIMITS } from "./limits.ts";
import { kevFixture } from "./test-fakes.ts";

const encode = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
const fixture = (): { vulnerabilities: Record<string, unknown>[] } =>
  JSON.parse(new TextDecoder().decode(kevFixture()));

test("reads the catalogue version, dates and ransomware use", () => {
  const result = parseKev(kevFixture(), DEFAULT_LIMITS);
  assert.ok(result.ok);
  assert.equal(result.value.catalogVersion, "2026.11.20");
  assert.equal(result.value.entries.size, 3);
  assert.deepEqual(result.value.entries.get("CVE-2021-44228"), {
    dateAdded: "2021-12-10",
    ransomware: true,
  });
  assert.equal(result.value.entries.get("CVE-2026-12345")?.ransomware, false);
});

test("refuses text that isn't JSON or UTF-8", () => {
  assert.equal(parseKev(new TextEncoder().encode("{ nope"), DEFAULT_LIMITS).ok, false);
  assert.equal(parseKev(new Uint8Array([0x7b, 0xff, 0x7d]), DEFAULT_LIMITS).ok, false);
});

test("refuses JSON in the wrong shape", () => {
  const cases: unknown[] = [
    [],
    { catalogVersion: "1", dateReleased: "2026-11-20T00:00:00Z", count: 0, vulnerabilities: [] },
    { ...fixture(), vulnerabilities: [{ ...fixture().vulnerabilities[0], cveID: "GHSA-1" }] },
    { ...fixture(), vulnerabilities: [{ ...fixture().vulnerabilities[0], dateAdded: "soon" }] },
    { ...fixture(), dateReleased: 42 },
  ];
  for (const value of cases) {
    const result = parseKev(encode(value), DEFAULT_LIMITS);
    assert.equal(result.ok, false, JSON.stringify(value).slice(0, 80));
  }
});

test("refuses a file over the size or entry cap", () => {
  const bytes = kevFixture();
  const small = { ...DEFAULT_LIMITS, kevMaxBytes: bytes.byteLength - 1 };
  const over = parseKev(bytes, small);
  assert.ok(!over.ok);
  assert.match(over.error, /cap/);
  const fewEntries = { ...DEFAULT_LIMITS, kevMaxEntries: 2 };
  assert.equal(parseKev(bytes, fewEntries).ok, false);
});

test("keeps the earliest date when a CVE is listed twice", () => {
  const value = fixture();
  const first = value.vulnerabilities[0];
  value.vulnerabilities.push({
    ...first,
    dateAdded: "2020-01-01",
    knownRansomwareCampaignUse: "x",
  });
  const result = parseKev(encode(value), DEFAULT_LIMITS);
  assert.ok(result.ok);
  assert.equal(result.value.entries.get("CVE-2021-44228")?.dateAdded, "2020-01-01");
});
