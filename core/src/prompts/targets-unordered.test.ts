import assert from "node:assert/strict";
import { test } from "node:test";
import { pkg } from "../../test/fixtures/findings/builders.ts";
import { fakeDeps } from "../../test/fixtures/prompts/scenarios.ts";
import type { Target } from "../api/findings.ts";
import { target as targetSchema } from "../api/findings.ts";
import { unitKeyOf } from "../findings/units.ts";
import { fakeFetch } from "../net/test-fakes.ts";
import type { OsvTargetAdvisory } from "./ranges.ts";
import {
  computeTargets,
  MAX_MAL_LOOKUPS_PER_TARGET,
  NOTE_NO_ONE_VERSION,
  type TargetDeps,
} from "./targets.ts";

const finding = pkg({ ecosystem: "PyPI", name: "requests", version: "2.19.0", recordIds: ["P-1"] });
const key = unitKeyOf(finding);

function ecosystemAdvisory(fixed: readonly string[]): OsvTargetAdvisory {
  const events = fixed.flatMap((v, i) => [{ introduced: i === 0 ? "0" : `${v}a0` }, { fixed: v }]);
  return {
    id: "P-1",
    affected: [
      { package: { ecosystem: "PyPI", name: "requests" }, ranges: [{ type: "ECOSYSTEM", events }] },
      // Another package in the same record: its fixes are never named for this one
      {
        package: { ecosystem: "PyPI", name: "urllib3" },
        ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }, { fixed: "9.9.9" }] }],
      },
    ],
  };
}

async function targetOf(fixed: readonly string[], deps: TargetDeps): Promise<Target> {
  const advisories = new Map([["P-1", ecosystemAdvisory(fixed)]]);
  const result = await computeTargets([finding], advisories, deps);
  assert.ok(result.ok);
  const [t] = result.targets[key] ?? [];
  assert.ok(t !== undefined && targetSchema.safeParse(t).success);
  return t;
}

// A fake OSV for requests, answering per version, recording each version asked about
function osvFor(answers: Record<string, Response | object>) {
  const asked: string[] = [];
  const net = fakeFetch(async (request) => {
    const body = (await request.json()) as { package: unknown; version: string };
    assert.deepEqual(body.package, { ecosystem: "PyPI", name: "requests" });
    asked.push(body.version);
    const answer = answers[body.version] ?? {};
    return answer instanceof Response ? answer : new Response(JSON.stringify(answer));
  });
  return { fetch: net.fetch, asked };
}

test("versions patchit can't order are each checked; one with a MAL- record isn't named", async () => {
  const osv = osvFor({ "2.31.0": { vulns: [{ id: "GHSA-x", aliases: ["MAL-2026-9"] }] } });
  const t = await targetOf(["2.20.0", "2.31.0", "2.32.0"], fakeDeps({}, { osvFetch: osv.fetch }));
  assert.ok(t.kind === "upgrade");
  assert.deepEqual([t.to, t.note, t.malCheck], [null, NOTE_NO_ONE_VERSION, "passed"]);
  assert.deepEqual(t.fixedVersions, ["2.20.0", "2.32.0"]);
  assert.deepEqual(osv.asked, ["2.20.0", "2.31.0", "2.32.0"]);
});

test("a failed lookup, or more versions than lookups, fails the check but names the rest", async () => {
  const failing = osvFor({ "2.20.0": new Response("busy", { status: 503 }) });
  const t = await targetOf(["2.20.0", "2.31.0"], fakeDeps({}, { osvFetch: failing.fetch }));
  assert.ok(t.kind === "upgrade");
  assert.deepEqual([t.malCheck, t.fixedVersions], ["failed", ["2.20.0", "2.31.0"]]);

  const many = Array.from({ length: MAX_MAL_LOOKUPS_PER_TARGET + 2 }, (_, i) => `2.${20 + i}.0`);
  const counted = osvFor({});
  const capped = await targetOf(many, fakeDeps({}, { osvFetch: counted.fetch }));
  assert.ok(capped.kind === "upgrade");
  assert.equal(counted.asked.length, MAX_MAL_LOOKUPS_PER_TARGET);
  assert.deepEqual([capped.malCheck, capped.fixedVersions], ["failed", many]);
});

test("offline, nothing is asked, and the versions are named as unchecked", async () => {
  const osv = osvFor({});
  const deps = fakeDeps({}, { osvFetch: osv.fetch, osvMode: "offline" });
  const t = await targetOf(["2.20.0"], deps);
  assert.ok(t.kind === "upgrade");
  assert.deepEqual([t.malCheck, t.fixedVersions, osv.asked], ["skipped_offline", ["2.20.0"], []]);
});
