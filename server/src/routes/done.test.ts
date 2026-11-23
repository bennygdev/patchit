import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { type FindingView, findingsResponse } from "@patchit/core/api/findings";
import { statsResponse } from "@patchit/core/api/stats";
import { doneResponse } from "@patchit/core/api/triage";
import { pkg, secret, workflow } from "../../test/fixtures/api/findings.ts";
import { type Api, addLocal, openApi, scanAndWait } from "../../test/fixtures/api/harness.ts";
import { errorCode, JSON_HEADERS } from "../http/test-app.ts";

let api: Api;
afterEach(async () => {
  await api?.close();
});

const FILES = {
  "src/config.ts": "a\nb\nconst apiKey = 'not-a-real-key';\n",
  ".github/workflows/ci.yml": "on: push\n",
  "package-lock.json": "{}",
};

async function scanned(): Promise<string> {
  api = await openApi({ files: FILES });
  api.lanes.osv = [pkg()];
  api.lanes.tree = [secret()];
  api.lanes.zizmor = [workflow()];
  const repoId = await addLocal(api);
  await scanAndWait(api, repoId);
  return repoId;
}

async function findingOf(repoId: string, fp: string): Promise<FindingView | undefined> {
  const res = await api.call("GET", `/api/repos/${repoId}/findings?scan=latest`);
  return findingsResponse.parse(await res.json()).findings.find((f) => f.fingerprint === fp);
}

// A scan must start after the mark; the clock is real, so let a millisecond pass
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("Mark done (DESIGN.md §3.7, §16.11)", () => {
  test("marked, still found by the next scan, then Fixed once it's gone", async () => {
    const repoId = await scanned();
    const p = pkg();
    const made = await api.call("POST", `/api/repos/${repoId}/done`, {
      fingerprints: [p.fingerprint],
    });
    assert.equal(made.status, 201);
    assert.deepEqual(doneResponse.parse(await made.json()), { marked: [p.fingerprint] });
    const waiting = await findingOf(repoId, p.fingerprint);
    assert.equal(waiting?.done?.state, "waiting");
    assert.equal(waiting?.triage, "open");
    assert.equal((await findingOf(repoId, secret().fingerprint))?.done, null);

    await tick();
    await scanAndWait(api, repoId);
    assert.equal((await findingOf(repoId, p.fingerprint))?.done?.state, "still_found");

    await tick();
    api.lanes.osv = [];
    await scanAndWait(api, repoId);
    const fixed = await findingOf(repoId, p.fingerprint);
    assert.deepEqual([fixed?.lifecycle, fixed?.done], ["not_observed", null]);
    // Marked before it went, so the mark is the fix time; the stats still parse
    const stats = statsResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/stats`)).json(),
    );
    assert.equal(stats.timeToFix.count, 1);
    const again = await api.call("POST", `/api/repos/${repoId}/done`, {
      fingerprints: [p.fingerprint],
    });
    assert.equal(await errorCode(again), "invalid_state");
    // The record is kept, so it can still be removed
    assert.equal(
      (await api.call("DELETE", `/api/repos/${repoId}/done/${p.fingerprint}`)).status,
      204,
    );
  });

  test("back after a Fixed period: no tick until it's marked again", async () => {
    const repoId = await scanned();
    const p = pkg();
    const path = `/api/repos/${repoId}/done`;
    assert.equal((await api.call("POST", path, { fingerprints: [p.fingerprint] })).status, 201);
    await tick();
    const stillScan = await scanAndWait(api, repoId);
    await tick();
    api.lanes.osv = [];
    const fixedScan = await scanAndWait(api, repoId);
    await tick();
    api.lanes.osv = [pkg()];
    await scanAndWait(api, repoId);
    const back = await findingOf(repoId, p.fingerprint);
    assert.deepEqual([back?.lifecycle, back?.triage, back?.done], ["reopened", "open", null]);
    // triage.json still holds the old mark: the reset is derived, not written
    const triage = await api.s.store.triage.get(repoId);
    assert.equal(triage.kind === "ok" ? triage.value.doneMarks.length : -1, 1);
    // A later scan that finds it again doesn't bring the old mark back
    await tick();
    await scanAndWait(api, repoId);
    const persisting = await findingOf(repoId, p.fingerprint);
    assert.deepEqual([persisting?.lifecycle, persisting?.done], ["persisting", null]);
    const old = await api.call("GET", `/api/repos/${repoId}/findings?scan=${fixedScan}`);
    const then = findingsResponse.parse(await old.json()).findings;
    assert.equal(then.find((f) => f.fingerprint === p.fingerprint)?.lifecycle, "not_observed");
    // An older scan reads as it did then: later scans don't reach back
    const before = await api.call("GET", `/api/repos/${repoId}/findings?scan=${stillScan}`);
    const was = findingsResponse.parse(await before.json()).findings;
    assert.equal(was.find((f) => f.fingerprint === p.fingerprint)?.done?.state, "still_found");
    assert.equal((await api.call("POST", path, { fingerprints: [p.fingerprint] })).status, 201);
    assert.equal((await findingOf(repoId, p.fingerprint))?.done?.state, "waiting");
  });

  test("unmarking: 204, then 404 when there's no mark", async () => {
    const repoId = await scanned();
    const s = secret();
    const path = `/api/repos/${repoId}/done`;
    assert.equal((await api.call("POST", path, { fingerprints: [s.fingerprint] })).status, 201);
    assert.equal((await api.call("DELETE", `${path}/${s.fingerprint}`)).status, 204);
    assert.equal((await findingOf(repoId, s.fingerprint))?.done, null);
    assert.equal(
      await errorCode(await api.call("DELETE", `${path}/${s.fingerprint}`)),
      "not_found",
    );
    const other = "0d1f5a37-2b8e-4c61-9f0a-7e3b2c1d4a55";
    const missing = await api.call("DELETE", `/api/repos/${other}/done/${s.fingerprint}`);
    assert.equal(await errorCode(missing), "not_found");
  });

  test("refuses unknown, non-open, empty, oversized and badly shaped requests", async () => {
    const repoId = await scanned();
    const path = `/api/repos/${repoId}/done`;
    const stranger = await api.call("POST", path, { fingerprints: ["a".repeat(64)] });
    const body = (await stranger.json()) as {
      error: { code: string; details: { path: string }[] };
    };
    assert.deepEqual(
      [body.error.code, body.error.details.map((d) => d.path)],
      ["invalid_request", ["fingerprints.0"]],
    );
    for (const bad of [
      { fingerprints: [] },
      { fingerprints: Array.from({ length: 1001 }, () => pkg().fingerprint) },
      { fingerprints: ["NOT-HEX"] },
      { fingerprints: [pkg().fingerprint], extra: true },
      {},
    ]) {
      assert.equal(await errorCode(await api.call("POST", path, bad)), "invalid_request");
    }
    assert.equal(
      await errorCode(await api.call("DELETE", `${path}/not-a-fingerprint`)),
      "invalid_request",
    );
    const ignored = await api.call("POST", `/api/repos/${repoId}/ignores`, {
      fingerprints: [workflow().fingerprint],
      reason: "no_time",
      justification: null,
      comment: null,
      expiry: { kind: "none" },
      fromAiSuggestion: false,
    });
    assert.equal(ignored.status, 201);
    const notOpen = await api.call("POST", path, { fingerprints: [workflow().fingerprint] });
    assert.equal(await errorCode(notOpen), "invalid_state");
    const none = await api.call("POST", `/api/repos/0d1f5a37-2b8e-4c61-9f0a-7e3b2c1d4a55/done`, {
      fingerprints: [pkg().fingerprint],
    });
    assert.equal(await errorCode(none), "not_found");
  });

  test("§13: session, Origin, Fetch Metadata, JSON only, body cap, no DELETE body", async () => {
    const repoId = await scanned();
    const path = `/api/repos/${repoId}/done`;
    const one = JSON.stringify({ fingerprints: [pkg().fingerprint] });
    const send = (headers: Record<string, string>, body = one, method = "POST") =>
      api.app.call(path, { method, headers, body });
    const withSession = { cookie: api.cookie, ...JSON_HEADERS };
    assert.equal(await errorCode(await send({ ...JSON_HEADERS })), "no_session");
    const foreign = await send({ ...withSession, origin: "http://127.0.0.1:9999" });
    assert.equal(await errorCode(foreign), "forbidden_origin");
    const site = await send({ ...withSession, "sec-fetch-site": "same-site" });
    assert.equal(await errorCode(site), "forbidden_origin");
    const form = await send({ ...withSession, "content-type": "text/plain" });
    assert.equal(await errorCode(form), "unsupported_media_type");
    const big = JSON.stringify({ fingerprints: [pkg().fingerprint], pad: "x".repeat(1_100_000) });
    assert.equal(await errorCode(await send(withSession, big)), "payload_too_large");
    const del = await api.app.call(`${path}/${pkg().fingerprint}`, {
      method: "DELETE",
      headers: { ...withSession, "content-length": "2" },
      body: "{}",
    });
    assert.equal(await errorCode(del), "invalid_request");
    const foreignDelete = await api.app.call(`${path}/${pkg().fingerprint}`, {
      method: "DELETE",
      headers: { cookie: api.cookie, origin: "http://localhost:9999" },
    });
    assert.equal(await errorCode(foreignDelete), "forbidden_origin");
    const query = await api.call("POST", `${path}?x=1`, { fingerprints: [pkg().fingerprint] });
    assert.equal(await errorCode(query), "invalid_request");
    // Nothing a refused request asked for was written
    assert.equal((await findingOf(repoId, pkg().fingerprint))?.done, null);
  });

  test("an older triage.json keeps its ignores and gains marks; a newer one is left alone", async () => {
    const repoId = await scanned();
    const file = join(api.root, "data", "repos", repoId, "triage.json");
    const ignore = {
      id: "6922167c-1684-4027-a04b-47208197df4d",
      fingerprint: workflow().fingerprint,
      ids: workflow().ids,
      reason: "no_time",
      justification: null,
      comment: null,
      expiry: { kind: "none" },
      createdAt: "2026-11-01T00:00:00Z",
      fromAiSuggestion: false,
      tierAtIgnore: "other",
    };
    const v1 = { schema: 1, ignores: [ignore], resolutions: [], dismissedSuggestions: [] };
    await writeFile(file, JSON.stringify(v1));
    assert.equal((await findingOf(repoId, workflow().fingerprint))?.triage, "ignored");
    const path = `/api/repos/${repoId}/done`;
    assert.equal((await api.call("POST", path, { fingerprints: [pkg().fingerprint] })).status, 201);
    const written = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual([written.schema, written.ignores.length, written.doneMarks.length], [2, 1, 1]);

    const newer = JSON.stringify({ schema: 3, everything: "different" });
    await writeFile(file, newer);
    const refused = await api.call("POST", path, { fingerprints: [pkg().fingerprint] });
    assert.equal(await errorCode(refused), "invalid_state");
    assert.equal(await readFile(file, "utf8"), newer);
  });

  test("forgetting the repository removes its marks with the rest of its triage", async () => {
    const repoId = await scanned();
    const path = `/api/repos/${repoId}/done`;
    assert.equal((await api.call("POST", path, { fingerprints: [pkg().fingerprint] })).status, 201);
    assert.equal((await api.call("DELETE", `/api/repos/${repoId}`)).status, 204);
    assert.equal((await api.s.store.triage.get(repoId)).kind, "missing");
    const late = await api.call("POST", path, { fingerprints: [pkg().fingerprint] });
    assert.equal(await errorCode(late), "not_found");
  });
});
