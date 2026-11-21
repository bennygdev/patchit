import assert from "node:assert/strict";
import { test } from "node:test";
import { pkg, secret } from "../../test/fixtures/findings/builders.ts";
import { createIgnoresRequest } from "../api/findings.ts";
import {
  createIgnores,
  type IgnoreInput,
  ignoreIssues,
  ignoreState,
  lapseOf,
  type StoredIgnore,
  storedIgnore,
} from "./ignores.ts";

const ID = "6922167c-1684-4027-a04b-47208197df4d";
const NOW = new Date("2026-11-21T08:00:00Z");
const base: IgnoreInput = {
  reason: "tolerable_risk",
  justification: null,
  comment: null,
  expiry: { kind: "none" },
  fromAiSuggestion: false,
};

function ignoreOf(o: Partial<StoredIgnore> = {}): StoredIgnore {
  return {
    id: ID,
    fingerprint: pkg().fingerprint,
    ids: pkg().ids,
    ...base,
    createdAt: "2026-11-01T00:00:00Z",
    tierAtIgnore: "other",
    ...o,
  };
}

test("comments are required for Not affected and False positive, and justifications only there", () => {
  const paths = (input: IgnoreInput) => ignoreIssues(input, null).map((i) => i.path);
  assert.deepEqual(paths({ ...base, reason: "false_positive" }), ["comment"]);
  assert.deepEqual(paths({ ...base, reason: "not_affected" }), ["comment", "justification"]);
  assert.deepEqual(
    paths({
      ...base,
      reason: "not_affected",
      comment: "Decoder is off",
      justification: "vulnerable_code_not_in_execute_path",
    }),
    [],
  );
  assert.deepEqual(paths({ ...base, justification: "component_not_present" }), ["justification"]);
  assert.deepEqual(paths({ ...base, reason: "false_positive", comment: "   " }), ["comment"]);
  assert.deepEqual(paths({ ...base, comment: "x".repeat(2001) }), ["comment"]);
  for (const reason of ["tolerable_risk", "fix_started", "no_time"] as const) {
    assert.deepEqual(paths({ ...base, reason }), [], reason);
  }
});

test("the rules agree with the API's request schema", () => {
  const inputs: IgnoreInput[] = [
    { ...base, reason: "false_positive" },
    { ...base, reason: "not_affected", comment: "ok" },
    { ...base, reason: "no_time", justification: "component_not_present" },
    { ...base, reason: "fix_started", comment: "PR open" },
  ];
  for (const input of inputs) {
    const api = createIgnoresRequest.safeParse({ ...input, fingerprints: [pkg().fingerprint] });
    assert.equal(api.success, ignoreIssues(input, null).length === 0, JSON.stringify(input));
  }
});

test("until a fix is available only for packages with no fixed version", () => {
  const until: IgnoreInput = { ...base, expiry: { kind: "fix_available" } };
  assert.deepEqual(ignoreIssues(until, pkg()), []);
  assert.equal(ignoreIssues(until, pkg({ fixedVersions: ["1.0.1"] }))[0]?.path, "expiry");
  assert.equal(ignoreIssues(until, secret())[0]?.path, "expiry");
});

test("creates one ignore per finding with the tier shown now", () => {
  const a = pkg({ name: "a" });
  const b = pkg({ name: "b" });
  const findings = new Map([
    [a.fingerprint, { finding: a, tier: "kev" as const }],
    [b.fingerprint, { finding: b, tier: "other" as const }],
  ]);
  let n = 0;
  const ids = [ID, "0b8a3c1e-2f4d-4e5a-9b6c-7d8e9f0a1b2c"];
  const made = createIgnores(
    { ...base, comment: "  Fine for now  ", fingerprints: [a.fingerprint, b.fingerprint] },
    findings,
    NOW,
    () => ids[n++] ?? ID,
  );
  assert.ok(made.ok);
  assert.deepEqual(
    made.ignores.map((i) => [i.fingerprint, i.tierAtIgnore, i.comment]),
    [
      [a.fingerprint, "kev", "Fine for now"],
      [b.fingerprint, "other", "Fine for now"],
    ],
  );
  for (const i of made.ignores) assert.equal(storedIgnore.safeParse(i).success, true);
  const unknown = createIgnores(
    { ...base, fingerprints: ["f".repeat(64)] },
    findings,
    NOW,
    () => ID,
  );
  assert.deepEqual(unknown.ok ? [] : unknown.issues.map((i) => i.path), ["fingerprints.0"]);
  const past = createIgnores(
    { ...base, expiry: { kind: "date", date: "2026-11-21" }, fingerprints: [a.fingerprint] },
    findings,
    NOW,
    () => ID,
  );
  assert.equal(past.ok, false, "today has already begun in UTC");
});

test("a date expiry lapses at the start of that day, UTC", () => {
  const ignore = ignoreOf({ expiry: { kind: "date", date: "2026-12-01" } });
  const at = (iso: string) => lapseOf(ignore, pkg(), "other", new Date(iso));
  assert.equal(at("2026-11-30T23:59:59.999Z"), null);
  assert.equal(at("2026-12-01T00:00:00.000Z"), "ignore_expired");
  // 07:30 on 1 December at UTC+8 is still 30 November in UTC
  assert.equal(at("2026-12-01T07:30:00+08:00"), null);
  assert.equal(at("2026-12-01T08:00:00+08:00"), "ignore_expired");
});

test("until a fix is available lapses when the latest scan reports a fixed version", () => {
  const ignore = ignoreOf({ expiry: { kind: "fix_available" } });
  assert.equal(lapseOf(ignore, pkg(), "other", NOW), null);
  assert.equal(lapseOf(ignore, pkg({ fixedVersions: ["1.0.1"] }), "other", NOW), "fix_available");
});

test("a tier rising to malicious or KEV lapses the ignore; other moves don't", () => {
  const at = (tierAtIgnore: StoredIgnore["tierAtIgnore"], now: StoredIgnore["tierAtIgnore"]) =>
    lapseOf(ignoreOf({ tierAtIgnore }), pkg(), now, NOW);
  assert.equal(at("other", "kev"), "tier_rose");
  assert.equal(at("likely_exploited", "malicious"), "tier_rose");
  assert.equal(at("kev", "malicious"), "tier_rose");
  assert.equal(at("other", "likely_exploited"), null);
  assert.equal(at("kev", "kev"), null);
  assert.equal(at("malicious", "malicious"), null);
  assert.equal(at("kev", "other"), null);
});

test("the newest active ignore wins; lapsed ones are kept and shown with why", () => {
  const lapsed = ignoreOf({ expiry: { kind: "date", date: "2026-11-10" } });
  const later = ignoreOf({
    id: "0b8a3c1e-2f4d-4e5a-9b6c-7d8e9f0a1b2c",
    createdAt: "2026-11-15T00:00:00Z",
  });
  const active = ignoreState([lapsed, later], pkg(), "other", NOW);
  assert.equal(active.active, true);
  assert.equal(active.shown?.id, later.id);
  const onlyLapsed = ignoreState([lapsed], pkg(), "other", NOW);
  assert.deepEqual(
    [onlyLapsed.active, onlyLapsed.lapse, onlyLapsed.shown?.lapsedBecause],
    [false, "ignore_expired", "ignore_expired"],
  );
  assert.deepEqual(ignoreState([], pkg(), "other", NOW), {
    shown: null,
    active: false,
    lapse: null,
  });
});

test("a stored ignore that breaks the rules doesn't parse", () => {
  assert.equal(storedIgnore.safeParse(ignoreOf()).success, true);
  assert.equal(storedIgnore.safeParse(ignoreOf({ reason: "false_positive" })).success, false);
});
