import assert from "node:assert/strict";
import { test } from "node:test";
import { ids } from "../../test/fixtures/api.ts";
import {
  baseline,
  emptyBody,
  fingerprint,
  httpsUrl,
  isoDate,
  isoTime,
  unitId,
  uuid,
} from "./common.ts";

test("IDs follow the contract's formats", () => {
  assert.equal(uuid.safeParse(ids.repo).success, true);
  assert.equal(uuid.safeParse("not-a-uuid").success, false);
  assert.equal(fingerprint.safeParse(ids.fingerprint).success, true);
  assert.equal(fingerprint.safeParse(ids.fingerprint.toUpperCase()).success, false);
  assert.equal(fingerprint.safeParse(ids.fingerprint.slice(1)).success, false);
  assert.equal(unitId.safeParse(ids.unit).success, true);
  assert.equal(unitId.safeParse(`${ids.unit}0`).success, false);
});

test("times are UTC with Z, dates are YYYY-MM-DD", () => {
  assert.equal(isoTime.safeParse("2026-11-21T08:00:00Z").success, true);
  assert.equal(isoTime.safeParse("2026-11-21T16:00:00+08:00").success, false);
  assert.equal(isoDate.safeParse("2026-11-21").success, true);
  assert.equal(isoDate.safeParse("21/11/2026").success, false);
});

test("links are https only", () => {
  assert.equal(httpsUrl.safeParse("https://github.com/login/device").success, true);
  assert.equal(httpsUrl.safeParse("http://github.com/login/device").success, false);
  assert.equal(httpsUrl.safeParse("javascript:alert(1)").success, false);
});

test("objects refuse unknown fields", () => {
  assert.equal(emptyBody.safeParse({}).success, true);
  assert.equal(emptyBody.safeParse({ extra: true }).success, false);
  const valid = { scanId: ids.scan, setAt: "2026-10-02T09:16:00Z", isFirstScan: true };
  assert.equal(baseline.safeParse(valid).success, true);
  assert.equal(baseline.safeParse({ ...valid, note: "x" }).success, false);
});
