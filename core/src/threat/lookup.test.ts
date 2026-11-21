import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEpss } from "./epss.ts";
import { parseKev } from "./kev.ts";
import { DEFAULT_LIMITS } from "./limits.ts";
import { createLookup } from "./lookup.ts";
import { epssFixture, kevFixture } from "./test-fakes.ts";

async function fixtureLookup() {
  const kev = parseKev(kevFixture(), DEFAULT_LIMITS);
  const epss = await parseEpss(epssFixture(), DEFAULT_LIMITS);
  assert.ok(kev.ok && epss.ok);
  return createLookup(kev.value, epss.value);
}

test("finds CVEs whatever their case or surrounding spaces", async () => {
  const lookup = await fixtureLookup();
  for (const id of ["CVE-2021-44228", "cve-2021-44228", " Cve-2021-44228\t"]) {
    assert.deepEqual(lookup.kev(id), { dateAdded: "2021-12-10", ransomware: true });
    assert.equal(lookup.epss(id)?.probability, 0.94358);
  }
});

test("finds nothing for missing CVEs and IDs that aren't CVEs", async () => {
  const lookup = await fixtureLookup();
  for (const id of ["CVE-2099-99999", "GHSA-jfh8-c2jp-5v3q", "MAL-2026-1", "", "CVE-21-1"]) {
    assert.equal(lookup.kev(id), null);
    assert.equal(lookup.epss(id), null);
  }
});

test("joins a finding's IDs: earliest KEV listing, highest EPSS", async () => {
  const lookup = await fixtureLookup();
  const join = lookup.forIds(["GHSA-x", "cve-2026-12345", "CVE-2021-44228", "CVE-2024-3094"]);
  assert.deepEqual(join.kev, { dateAdded: "2021-12-10", ransomware: true });
  assert.equal(join.epss?.probability, 0.94358);
  assert.deepEqual(lookup.forIds(["GHSA-x"]), { kev: null, epss: null });
  assert.deepEqual(lookup.available, { kev: true, epss: true });
});

test("with no data, every lookup is empty", () => {
  const lookup = createLookup(null, null);
  assert.deepEqual(lookup.available, { kev: false, epss: false });
  assert.deepEqual(lookup.forIds(["CVE-2021-44228"]), { kev: null, epss: null });
});
