import assert from "node:assert/strict";
import { test } from "node:test";
import type { AiPassStatus } from "@patchit/core/api/scans";
import { explainMoreLabel, passActions, passProgress, passTally, passText } from "./pass-text.ts";

const base: AiPassStatus = {
  state: "running",
  provider: "openai-compatible",
  model: "m",
  done: 3,
  total: 10,
  declined: 1,
  failed: 0,
  pausedUntil: null,
  firstUnitId: null,
  error: null,
  remaining: 7,
};
const time = (iso: string) => `at ${iso}`;

test("the tally names declines and failures inside the done count", () => {
  assert.equal(passTally(base), "AI explanations 3 of 10 (1 declined)");
  assert.equal(
    passTally({ ...base, declined: 0, failed: 2 }),
    "AI explanations 3 of 10 (2 failed)",
  );
  assert.equal(passTally({ ...base, declined: 0 }), "AI explanations 3 of 10");
});

test("every pass state has its line and its actions", () => {
  const cases: [AiPassStatus, string, string[]][] = [
    [{ ...base, state: "off" }, "Not run: Explain automatically is off in Settings", ["settings"]],
    [{ ...base, state: "no_provider" }, "Not run: no AI provider chosen", ["settings"]],
    [
      { ...base, state: "awaiting_consent" },
      "Waiting for you to check what will be sent",
      ["review", "stop"],
    ],
    [{ ...base, state: "queued" }, "Queued", ["stop"]],
    [base, "AI explanations 3 of 10 (1 declined)", ["stop"]],
    [
      { ...base, state: "paused_rate_limit", pausedUntil: "T" },
      "AI explanations 3 of 10 (1 declined). Paused by the provider's rate limit until at T",
      ["stop"],
    ],
    [{ ...base, state: "stopped" }, "AI explanations 3 of 10 (1 declined). Stopped", ["resume"]],
    [
      { ...base, state: "failed", error: { code: "upstream_error", message: "Bad key." } },
      "AI explanations 3 of 10 (1 declined). Stopped: Bad key.",
      ["resume", "settings"],
    ],
    [{ ...base, state: "done", total: 0, done: 0, remaining: 0 }, "Nothing new to explain", []],
    [
      { ...base, state: "done", total: 0, done: 0, declined: 0, remaining: 5 },
      "Not run: 5 units over this scan's limit",
      ["explain_more"],
    ],
    [{ ...base, state: "done", remaining: 0 }, "AI explanations 3 of 10 (1 declined)", []],
    [
      { ...base, state: "done", remaining: 1 },
      "AI explanations 3 of 10 (1 declined). 1 unit over this scan's limit",
      ["explain_more"],
    ],
  ];
  for (const [ai, text, actions] of cases) {
    assert.equal(passText(ai, time), text, ai.state);
    assert.deepEqual(passActions(ai), actions, ai.state);
  }
});

test("a failed pass with no error still says why", () => {
  assert.match(passText({ ...base, state: "failed", error: null }, time), /rejected the key/);
});

test("Explain the rest names what it adds, 50 at a time", () => {
  assert.equal(explainMoreLabel(7), "Explain the rest (7)");
  assert.equal(explainMoreLabel(50), "Explain the rest (50)");
  assert.equal(explainMoreLabel(120), "Explain 50 more (120 left)");
});

test("the bar fills with done units and stays empty without a pass", () => {
  assert.deepEqual(passProgress(base), { done: 3, total: 10 });
  assert.equal(passProgress({ ...base, state: "off" }), null);
  assert.equal(passProgress({ ...base, total: 0 }), null);
  assert.deepEqual(passProgress({ ...base, done: 12 }), { done: 10, total: 10 });
});
