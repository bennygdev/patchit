import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { type StdinScanner, stdinScanner } from "../../../test/fixtures/ai/betterleaks.ts";
import { memoryStore, passSetup, REF } from "../../../test/fixtures/ai/pass.ts";
import { anthropicMessage, validReply } from "../../../test/fixtures/ai/providers.ts";
import { consentFor } from "../../../test/fixtures/ai/units.ts";
import { inputHashOf } from "../prepare.ts";
import { EXPLAIN_MORE_UNITS, passStatus, remainingOf } from "./state.ts";

let scanner: StdinScanner;
before(async () => {
  scanner = await stdinScanner();
});
after(() => scanner.cleanup());

const ok = () => anthropicMessage(validReply(["f1"]));
const unitOf = (body: string): string => JSON.parse(JSON.parse(body).messages[0].content).unit.kind;

describe("the automatic pass", () => {
  test("explains each unit in rank order, one call at a time, and records each", async () => {
    const s = await passSetup(scanner, { answers: [ok(), ok(), ok()] });
    const started = await s.runner.start(REF);
    assert.equal(started.queue.length, 3);
    await s.runner.settled();
    const state = s.store.passes.get(REF.scanId);
    assert.equal(state?.state, "done");
    assert.deepEqual(state && passStatus(state), {
      state: "done",
      provider: "anthropic",
      model: "claude-haiku-5-5",
      done: 3,
      total: 3,
      declined: 0,
      failed: 0,
      remaining: 0,
      pausedUntil: null,
      firstUnitId: null,
      error: null,
    });
    assert.deepEqual(
      s.fake.seen.map((x) => unitOf(x.body)),
      ["package", "file", "file"],
    );
    assert.equal(s.fake.maxInFlight, 1);
    for (const u of s.units) {
      assert.equal(s.store.explanations.get(`${REF.repoId}/${u.unitId}`)?.state, "current");
    }
    assert.ok(
      s.progress.some((p) => p.state === "running" && p.currentUnitId === s.units[0]?.unitId),
    );
  });

  test("two scans' passes still make one call at a time", async () => {
    const s = await passSetup(scanner, { answers: [ok(), ok(), ok(), ok(), ok(), ok()] });
    const other = {
      repoId: "33333333-3333-4333-8333-333333333333",
      scanId: "44444444-4444-4444-8444-444444444444",
    };
    await Promise.all([s.runner.start(REF), s.runner.start(other)]);
    await s.runner.settled();
    assert.equal(s.fake.seen.length, 6);
    assert.equal(s.fake.maxInFlight, 1);
    assert.equal(s.store.passes.get(other.scanId)?.state, "done");
  });

  test("skips units whose explanation has the same inputHash", async () => {
    const s = await passSetup(scanner, { answers: [ok(), ok()] });
    const first = s.units[0];
    assert.ok(first);
    const resolved = await s.h.service.resolved();
    assert.ok(resolved.ok);
    s.store.explanations.set(`${REF.repoId}/${first.unitId}`, {
      inputHash: inputHashOf(first.input, resolved.value),
      provider: "anthropic",
      model: "claude-haiku-5-5",
      baseUrl: "https://api.anthropic.com",
      trainsOnInput: false,
      createdAt: "2026-11-21T04:00:00Z",
      state: "current",
      output: null,
      declined: null,
      error: null,
      sentSystemPromptVersion: 1,
      sentPayload: "{}",
    });
    const started = await s.runner.start(REF);
    assert.deepEqual(
      started.queue,
      s.units.slice(1).map((u) => u.unitId),
    );
    await s.runner.settled();
    assert.equal(s.fake.seen.length, 2);
  });

  test("the cap per scan, then Explain the rest", async () => {
    const s = await passSetup(scanner, {
      answers: [ok(), ok(), ok()],
      settings: { maxUnitsPerScan: 1 },
    });
    await s.runner.start(REF);
    await s.runner.settled();
    const capped = s.store.passes.get(REF.scanId);
    assert.ok(capped);
    assert.equal(capped.state, "done");
    assert.equal(passStatus(capped).total, 1);
    assert.equal(remainingOf(capped), 2);
    assert.equal(s.fake.seen.length, 1);
    const more = await s.runner.explainMore(REF);
    assert.equal(more?.limit, 1 + EXPLAIN_MORE_UNITS);
    await s.runner.settled();
    const finished = s.store.passes.get(REF.scanId);
    assert.equal(finished?.state, "done");
    assert.equal(finished?.explained, 3);
    assert.equal(s.fake.seen.length, 3);
  });

  test("a cap of 0 sends nothing", async () => {
    const s = await passSetup(scanner, { answers: [ok()], settings: { maxUnitsPerScan: 0 } });
    await s.runner.start(REF);
    await s.runner.settled();
    assert.equal(s.store.passes.get(REF.scanId)?.state, "done");
    assert.equal(s.fake.seen.length, 0);
  });

  test("waits in awaiting_consent with the first unit, and the OK resumes it", async () => {
    const s = await passSetup(scanner, { answers: [ok(), ok(), ok()], settings: { consents: [] } });
    await s.runner.start(REF);
    await s.runner.settled();
    const waiting = s.store.passes.get(REF.scanId);
    assert.equal(waiting?.state, "awaiting_consent");
    assert.equal(waiting?.firstUnitId, s.units[0]?.unitId);
    assert.equal(s.fake.seen.length, 0);
    s.h.settings = {
      ...s.h.settings,
      consents: [consentFor("anthropic", "https://api.anthropic.com")],
    };
    await s.runner.consentGranted();
    await s.runner.settled();
    assert.equal(s.store.passes.get(REF.scanId)?.state, "done");
    assert.equal(s.fake.seen.length, 3);
  });

  test("stop ends the pass mid-call, and nothing more is sent", async () => {
    // The stopped call still takes its answer, so the resumed pass needs three more
    const s = await passSetup(scanner, { answers: [ok(), ok(), ok(), ok()] });
    s.fake.hold = true;
    await s.runner.start(REF);
    while (s.fake.seen.length === 0) await new Promise((r) => setImmediate(r));
    const stopped = await s.runner.stop(REF);
    assert.equal(stopped?.state, "stopped");
    s.fake.release();
    await s.runner.settled();
    assert.equal(s.store.passes.get(REF.scanId)?.state, "stopped");
    assert.equal(s.fake.seen.length, 1);
    assert.equal(s.store.explanations.size, 0);
    const resumed = await s.runner.resume(REF);
    assert.equal(resumed.state, "queued");
    s.fake.hold = false;
    await s.runner.settled();
    assert.equal(s.store.passes.get(REF.scanId)?.state, "done");
  });

  test("a newer scan's pass for the same repository replaces the older one", async () => {
    const s = await passSetup(scanner, { answers: [ok(), ok(), ok(), ok()] });
    s.fake.hold = true;
    await s.runner.start(REF);
    const newer = { ...REF, scanId: "55555555-5555-4555-8555-555555555555" };
    await s.runner.start(newer);
    assert.equal(s.store.passes.get(REF.scanId)?.state, "stopped");
    s.fake.hold = false;
    s.fake.release();
    await s.runner.settled();
    assert.equal(s.store.passes.get(newer.scanId)?.state, "done");
  });

  test("off, no provider, and no key never call the provider", async () => {
    for (const [settings, env, want] of [
      [{ autoExplain: false }, undefined, "off"],
      [{ provider: null, model: null }, undefined, "no_provider"],
      [{}, {}, "failed"],
    ] as const) {
      const s = await passSetup(scanner, {
        answers: [ok()],
        settings,
        ...(env === undefined ? {} : { env }),
      });
      await s.runner.start(REF);
      await s.runner.settled();
      const state = s.store.passes.get(REF.scanId);
      assert.equal(state?.state, want);
      if (want === "failed") assert.equal(state?.error?.code, "key_missing");
      assert.equal(s.fake.seen.length, 0);
    }
  });

  test("a missing Betterleaks fails the pass before anything is sent", async () => {
    scanner.fail = "missing";
    try {
      const s = await passSetup(scanner, { answers: [ok()] });
      await s.runner.start(REF);
      await s.runner.settled();
      const state = s.store.passes.get(REF.scanId);
      assert.equal(state?.state, "failed");
      assert.equal(state?.error?.code, "scanner_unavailable");
      assert.equal(s.fake.seen.length, 0);
    } finally {
      scanner.fail = "none";
    }
  });

  test("a running pass carries on after a restart, where it stopped", async () => {
    const store = memoryStore([]);
    const first = await passSetup(scanner, { answers: [ok()], settings: { maxUnitsPerScan: 1 } });
    store.unitsOf = () => first.units;
    const s1 = await passSetup(scanner, { answers: [ok()], store });
    await s1.runner.start(REF);
    await s1.runner.settled();
    const saved = store.passes.get(REF.scanId);
    assert.ok(saved);
    // As if patchit stopped after the first unit, mid-run
    store.passes.set(REF.scanId, { ...saved, state: "running" });
    const s2 = await passSetup(scanner, { answers: [ok(), ok()], store });
    await s2.runner.restore(REF);
    await s2.runner.settled();
    assert.equal(store.passes.get(REF.scanId)?.state, "done");
    assert.equal(store.passes.get(REF.scanId)?.explained, 3);
    assert.deepEqual(
      s2.fake.seen.map((x) => unitOf(x.body)),
      ["file", "file"],
    );
  });
});
