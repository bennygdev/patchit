import assert from "node:assert/strict";
import { test } from "node:test";
import { ids, unitExample } from "../../test/fixtures/api.ts";
import { notObserved, pkg, secret, stored } from "../../test/fixtures/findings/builders.ts";
import { confirmDraft, dismissal } from "./ai-suggestion.ts";
import { ignoreIssues } from "./ignores.ts";
import { storedFinding } from "./schema.ts";
import { buildUnits, emptyUnit, unitIdOf, unitKeyOf } from "./units.ts";

test("unitId is the first 16 hex characters of the key's SHA-256", () => {
  assert.equal(unitIdOf(unitExample.key), ids.unit);
  assert.equal(unitKeyOf(pkg({ name: "tar-stream-lite", version: "2.2.0" })), unitExample.key);
  assert.equal(unitKeyOf(secret({ path: "scripts/seed.ts" })), "file:scripts/seed.ts");
});

test("unit titles: upgrade, remove a malicious package, or fix a file", () => {
  const titles = buildUnits([
    { ...pkg({ name: "lib", version: "2.0.0" }), rank: 3 },
    { ...pkg({ recordIds: ["MAL-2026-9"], name: "evil" }), rank: 1 },
    { ...secret({ path: "a/b.ts" }), rank: 2 },
  ]).map((u) => u.title);
  assert.deepEqual(titles, ["Remove evil (malicious)", "Fix a/b.ts", "Upgrade lib 2.0.0 in npm"]);
  const long = emptyUnit(secret({ path: `${"d/".repeat(300)}x.ts` }));
  assert.equal([...long.title].length, 200);
  assert.deepEqual([long.rank, long.fingerprints], [null, []]);
});

test("Confirm drafts a false_positive ignore that passes the rules; Dismiss keys on the hash", () => {
  const draft = confirmDraft({ kind: "false_positive", reason: "Only in a test fixture" });
  assert.deepEqual(ignoreIssues(draft, null), []);
  assert.deepEqual([draft.reason, draft.fromAiSuggestion], ["false_positive", true]);
  const d = dismissal(
    ids.fingerprint,
    { inputHash: "c".repeat(64) },
    new Date("2026-11-21T00:00:00Z"),
  );
  assert.deepEqual(d, {
    fingerprint: ids.fingerprint,
    inputHash: "c".repeat(64),
    at: "2026-11-21T00:00:00.000Z",
  });
});

test("the stored shape refuses findings whose state doesn't add up", () => {
  const ok = stored(pkg());
  assert.equal(storedFinding.safeParse(ok).success, true);
  assert.equal(storedFinding.safeParse(notObserved(pkg())).success, true);
  const bad = [
    { ...ok, observed: true, notChecked: true },
    { ...ok, observed: false, notChecked: false, lifecycle: "persisting" },
    { ...ok, lifecycle: "resolved" },
    { ...ok, previousFingerprints: [ok.fingerprint] },
    { ...ok, ids: ["GHSA-other", ...ok.ids] },
    { ...ok, kind: "secret" },
    {
      ...stored(secret()),
      secret: { ...stored(secret()).secret, redactedMatch: "key = sk_live_x" },
    },
    { ...ok, location: { path: "a", line: 0, endLine: null } },
    { ...ok, extra: true },
  ];
  for (const value of bad) {
    assert.equal(storedFinding.safeParse(value).success, false, JSON.stringify(value).slice(0, 80));
  }
});
