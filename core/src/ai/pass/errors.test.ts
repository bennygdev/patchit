import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { type StdinScanner, stdinScanner } from "../../../test/fixtures/ai/betterleaks.ts";
import { fakeClock, memoryStore, passSetup, REF } from "../../../test/fixtures/ai/pass.ts";
import {
  anthropicMessage,
  anthropicRefusal,
  json,
  validReply,
} from "../../../test/fixtures/ai/providers.ts";
import { consentFor } from "../../../test/fixtures/ai/units.ts";
import { RATE_LIMIT_MAX_BACKOFF_MS, SERVER_RETRY_DELAYS_MS } from "./clock.ts";

let scanner: StdinScanner;
before(async () => {
  scanner = await stdinScanner();
});
after(() => scanner.cleanup());

const ok = () => anthropicMessage(validReply(["f1"]));
const limited = (headers: Record<string, string> = {}) =>
  json(429, { type: "error", error: { type: "rate_limit_error", message: "slow down" } }, headers);
const SECOND = 1000;

function pausedFor(s: Awaited<ReturnType<typeof passSetup>>): number | null {
  const state = s.store.passes.get(REF.scanId);
  if (state?.state !== "paused_rate_limit" || state.pausedUntil === null) return null;
  return Date.parse(state.pausedUntil) - s.clock.now().getTime();
}

describe("rate limits", () => {
  test("a 429 with retry-after pauses until then, then the same unit goes again", async () => {
    const s = await passSetup(scanner, {
      answers: [limited({ "retry-after": "120" }), ok(), ok(), ok()],
    });
    await s.runner.start(REF);
    await s.runner.settled();
    assert.equal(pausedFor(s), 120 * SECOND);
    s.clock.advance(119 * SECOND);
    await s.runner.settled();
    assert.equal(s.fake.seen.length, 1);
    s.clock.advance(SECOND);
    await s.runner.settled();
    assert.equal(s.store.passes.get(REF.scanId)?.state, "done");
    assert.equal(s.store.passes.get(REF.scanId)?.explained, 3);
    assert.equal(s.fake.seen[1]?.body, s.fake.seen[0]?.body);
  });

  test("without retry-after it backs off from 30 seconds, doubling to 15 minutes", async () => {
    const waits = [30, 60, 120, 240, 480, 900, 900].map((n) => n * SECOND);
    const s = await passSetup(scanner, {
      answers: [...waits.map(() => limited()), ok(), limited(), ok(), ok()],
    });
    await s.runner.start(REF);
    for (const wait of waits) {
      await s.runner.settled();
      assert.equal(pausedFor(s), wait);
      s.clock.advance(wait);
    }
    await s.runner.settled();
    assert.ok(waits.at(-1) === RATE_LIMIT_MAX_BACKOFF_MS);
    // A good answer resets the back-off
    assert.equal(pausedFor(s), 30 * SECOND);
    s.clock.advance(30 * SECOND);
    await s.runner.settled();
    assert.equal(s.store.passes.get(REF.scanId)?.state, "done");
  });

  test("a pause survives a restart, and resumes when it's over", async () => {
    const clock = fakeClock();
    const store = memoryStore([]);
    const s1 = await passSetup(scanner, {
      answers: [limited({ "retry-after": "60" })],
      clock,
      store,
    });
    store.unitsOf = () => s1.units;
    await s1.runner.start(REF);
    await s1.runner.settled();
    await s1.runner.close();
    assert.equal(store.passes.get(REF.scanId)?.state, "paused_rate_limit");
    const s2 = await passSetup(scanner, { answers: [ok(), ok(), ok()], clock, store });
    await s2.runner.restore(REF);
    await s2.runner.settled();
    assert.equal(s2.fake.seen.length, 0);
    clock.advance(60 * SECOND);
    await s2.runner.settled();
    assert.equal(store.passes.get(REF.scanId)?.state, "done");
    assert.equal(s2.fake.seen.length, 3);
  });
});

describe("errors", () => {
  test("401 stops the pass: the provider rejected the key", async () => {
    const s = await passSetup(scanner, {
      answers: [json(401, { error: { message: "no" } }), ok()],
    });
    await s.runner.start(REF);
    await s.runner.settled();
    const state = s.store.passes.get(REF.scanId);
    assert.equal(state?.state, "failed");
    assert.match(state?.error?.message ?? "", /rejected the key \(401\)/);
    assert.equal(s.fake.seen.length, 1);
  });

  test("5xx and network errors retry twice with back-off, then the unit fails and the pass goes on", async () => {
    const s = await passSetup(scanner, {
      answers: [
        json(503, { error: { message: "busy" } }),
        () => {
          throw new TypeError("socket hang up");
        },
        json(500, { error: { message: "oops" } }),
        ok(),
        ok(),
      ],
    });
    await s.runner.start(REF);
    for (const delay of SERVER_RETRY_DELAYS_MS) {
      await s.runner.settled();
      assert.deepEqual(s.clock.pending(), [delay]);
      s.clock.advance(delay);
    }
    await s.runner.settled();
    const state = s.store.passes.get(REF.scanId);
    assert.equal(state?.state, "done");
    assert.deepEqual([state?.failed, state?.explained], [1, 2]);
    const first = s.units[0]?.unitId ?? "";
    assert.equal(s.store.explanations.get(`${REF.repoId}/${first}`)?.state, "failed");
    assert.equal(s.fake.seen.length, 5);
  });

  test("a refusal marks the unit declined and moves on", async () => {
    const s = await passSetup(scanner, { answers: [anthropicRefusal("cyber"), ok(), ok()] });
    await s.runner.start(REF);
    await s.runner.settled();
    const state = s.store.passes.get(REF.scanId);
    assert.deepEqual([state?.state, state?.declined, state?.explained], ["done", 1, 2]);
    const first = s.units[0]?.unitId ?? "";
    const record = s.store.explanations.get(`${REF.repoId}/${first}`);
    assert.equal(record?.declined?.category, "cyber");
  });

  test("the fallback model takes a refused unit once", async () => {
    const s = await passSetup(scanner, {
      answers: [anthropicRefusal("cyber"), ok(), ok(), ok()],
      settings: { fallbackModel: "claude-sonnet-5-5" },
    });
    await s.runner.start(REF);
    await s.runner.settled();
    const state = s.store.passes.get(REF.scanId);
    assert.deepEqual([state?.explained, state?.declined], [3, 0]);
    const first = s.units[0]?.unitId ?? "";
    assert.equal(s.store.explanations.get(`${REF.repoId}/${first}`)?.model, "claude-sonnet-5-5");
  });

  test("OpenAI's cyber_policy stops the pass and says why", async () => {
    const cyber = json(400, {
      error: { message: "flagged", type: "invalid_request_error", code: "cyber_policy" },
    });
    const s = await passSetup(scanner, {
      answers: [cyber, json(200, {}), json(200, {})],
      settings: {
        provider: "openai",
        model: "gpt-6-luna",
        consents: [consentFor("openai", "https://api.openai.com/v1")],
      },
    });
    await s.runner.start(REF);
    await s.runner.settled();
    const state = s.store.passes.get(REF.scanId);
    assert.equal(state?.state, "failed");
    assert.match(state?.error?.message ?? "", /cyber_policy/);
    assert.equal(state?.declined, 1);
    assert.equal(s.fake.seen.length, 1);
  });

  test("an invalid reply is retried once, then the unit is invalid_output", async () => {
    const s = await passSetup(scanner, {
      answers: [anthropicMessage("{ nope"), anthropicMessage('{"summary": 1}'), ok(), ok()],
    });
    await s.runner.start(REF);
    await s.runner.settled();
    const state = s.store.passes.get(REF.scanId);
    assert.deepEqual([state?.failed, state?.explained], [1, 2]);
    const first = s.units[0]?.unitId ?? "";
    assert.equal(s.store.explanations.get(`${REF.repoId}/${first}`)?.state, "invalid_output");
  });
});
