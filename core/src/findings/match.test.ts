import assert from "node:assert/strict";
import { test } from "node:test";
import { pkg, secret, stored } from "../../test/fixtures/findings/builders.ts";
import { mergeAliasGroups } from "./aliases.ts";
import { createMatchIndex, matchesRecord, sameFinding } from "./match.ts";

test("merges alias groups that share any ID into one finding", () => {
  const merged = mergeAliasGroups([
    { recordIds: ["GHSA-bbbb"], aliases: ["CVE-2026-1"] },
    { recordIds: ["PYSEC-2026-7"], aliases: ["CVE-2026-1", "CVE-2026-2"] },
    { recordIds: ["GHSA-zzzz"], aliases: [] },
  ]);
  assert.deepEqual(merged, [
    {
      primaryId: "GHSA-bbbb",
      ids: ["GHSA-bbbb", "PYSEC-2026-7", "CVE-2026-1", "CVE-2026-2"],
      recordIds: ["GHSA-bbbb", "PYSEC-2026-7"],
    },
    { primaryId: "GHSA-zzzz", ids: ["GHSA-zzzz"], recordIds: ["GHSA-zzzz"] },
  ]);
});

test("merges chains: A shares with B, B with C", () => {
  const merged = mergeAliasGroups([
    { recordIds: ["GHSA-c"], aliases: ["CVE-2026-1002"] },
    { recordIds: ["GHSA-a"], aliases: ["CVE-2026-1001"] },
    { recordIds: ["GHSA-b"], aliases: ["CVE-2026-1001", "CVE-2026-1002"] },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.primaryId, "GHSA-a");
});

test("matches across scans when OSV adds a record that changes primaryId", () => {
  const before = pkg({ recordIds: ["GHSA-mmmm"], aliases: ["CVE-2026-5"] });
  // OSV merged an older-numbered record into the group, so primaryId and the fingerprint moved
  const after = pkg({ recordIds: ["GHSA-mmmm", "GHSA-aaaa"], aliases: ["CVE-2026-5"] });
  assert.notEqual(before.fingerprint, after.fingerprint);
  assert.equal(sameFinding(before, after), true);
  assert.equal(matchesRecord(after, { fingerprint: before.fingerprint, ids: before.ids }), true);
});

test("IDs alone don't match a different version, path or kind", () => {
  const base = pkg({ recordIds: ["GHSA-mmmm"] });
  assert.equal(sameFinding(base, pkg({ recordIds: ["GHSA-mmmm"], version: "2.0.0" })), false);
  assert.equal(
    sameFinding(base, pkg({ recordIds: ["GHSA-mmmm"], path: "b/package-lock.json" })),
    false,
  );
  assert.equal(sameFinding(base, pkg({ recordIds: ["GHSA-other"] })), false);
  const s = secret();
  assert.equal(sameFinding(s, secret({ occurrence: 1 })), false);
  assert.equal(
    matchesRecord(s, { fingerprint: secret({ occurrence: 1 }).fingerprint, ids: s.ids }),
    false,
  );
});

test("a record from another path never matches, even with shared IDs", () => {
  const elsewhere = pkg({ recordIds: ["GHSA-aaaa"], path: "web/package-lock.json" });
  const here = pkg({ recordIds: ["GHSA-aaaa", "GHSA-0000"] });
  assert.equal(
    matchesRecord(here, { fingerprint: elsewhere.fingerprint, ids: elsewhere.ids }),
    false,
  );
});

test("previous fingerprints still match records made before the change", () => {
  const old = pkg({ recordIds: ["GHSA-x"] });
  const now = stored(pkg({ recordIds: ["GHSA-y"] }), { previousFingerprints: [old.fingerprint] });
  assert.equal(matchesRecord(now, { fingerprint: old.fingerprint, ids: ["GHSA-x"] }), true);
});

test("the index orders matches: same fingerprint, then most shared IDs", () => {
  const exact = stored(pkg({ recordIds: ["GHSA-b", "GHSA-c"] }));
  const two = stored(pkg({ recordIds: ["GHSA-a", "GHSA-b"], aliases: ["CVE-2026-1001"] }));
  const one = stored(pkg({ recordIds: ["GHSA-0", "GHSA-c"] }));
  const index = createMatchIndex([one, two, exact]);
  const probe = pkg({ recordIds: ["GHSA-b", "GHSA-c"], aliases: ["CVE-2026-1001"] });
  assert.deepEqual(
    index.matches(probe).map((m) => m.fingerprint),
    [exact.fingerprint, two.fingerprint, one.fingerprint],
  );
  assert.equal(createMatchIndex([]).best(probe), null);
});
