import assert from "node:assert/strict";
import { test } from "node:test";
import type { StoredFinding } from "@patchit/core/findings/schema";
import { type Before, localAt, repoIds, withDaily } from "../../test/fixtures/daily/setup.ts";
import {
  fp,
  packageFinding,
  scanExample,
  triageExample,
} from "../../test/fixtures/store/examples.ts";

const [id] = repoIds;
const baselineId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const previousId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const seen = (n: number, lifecycle: StoredFinding["lifecycle"]): StoredFinding =>
  packageFinding(n, { lifecycle });

const malicious = (n: number): StoredFinding => {
  const f = packageFinding(n);
  return f.kind === "package" ? { ...f, package: { ...f.package, malicious: true } } : f;
};

test("the baseline comparison counts new, new KEV and new malicious findings", async () => {
  const before: Before = async (store) => {
    const scan = (scanId: string, startedAt: string, findings: StoredFinding[]) =>
      scanExample({ id: scanId, repoId: id, startedAt, finishedAt: startedAt, findings });
    // The first scan is the baseline; the user's scan since then added finding 7
    assert.ok(
      (await store.scans.put(scan(baselineId, "2026-11-10T00:00:00Z", [seen(1, "new")]))).ok,
    );
    assert.ok(
      (
        await store.scans.put(
          scan(previousId, "2026-11-15T00:00:00Z", [seen(1, "persisting"), seen(7, "new")]),
        )
      ).ok,
    );
    const ignore = triageExample.ignores[0];
    assert.ok(ignore);
    const ignored = packageFinding(4);
    await store.triage.put(id, {
      ...triageExample,
      ignores: [{ ...ignore, fingerprint: fp(4), ids: ignored.ids, expiry: { kind: "none" } }],
    });
  };
  const daily = [
    seen(1, "persisting"),
    seen(7, "persisting"),
    seen(2, "new"),
    malicious(3),
    seen(4, "new"),
    seen(6, "new"),
  ];
  await withDaily(
    {
      repos: [localAt(id, "2026-11-01T00:00:00Z")],
      kevCves: ["CVE-2026-1002"],
      behaviour: () => ({ kind: "done", findings: daily }),
      before,
    },
    async ({ job }) => {
      const summary = await job.runNow();
      const result = summary.results[0];
      assert.ok(result?.outcome === "scanned");
      // 7 is new since the baseline but not since the last scan; 4 is ignored, so not open
      assert.deepEqual(result.counts, {
        newSinceBaseline: 4,
        newSinceLast: 3,
        newKev: 1,
        newMalicious: 1,
      });
    },
  );
});

test("the first scan of a repository is its own baseline, so nothing is new since it", async () => {
  await withDaily(
    {
      repos: [localAt(id, "2026-11-01T00:00:00Z")],
      kevCves: ["CVE-2026-1002"],
      behaviour: () => ({ kind: "done", findings: [seen(2, "new")] }),
    },
    async ({ job }) => {
      const result = (await job.runNow()).results[0];
      assert.ok(result?.outcome === "scanned");
      assert.deepEqual(result.counts, {
        newSinceBaseline: 0,
        newSinceLast: 1,
        newKev: 0,
        newMalicious: 0,
      });
    },
  );
});
