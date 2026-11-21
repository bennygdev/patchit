import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_UNITS_PER_SCAN, settings, settingsPatch } from "./settings.ts";

// The first-run defaults (DESIGN.md §16.14)
const firstRun = {
  osv: { mode: "online" },
  ai: {
    provider: null,
    model: null,
    fallbackModel: null,
    baseUrl: null,
    geminiTier: "free",
    customTrainsOnInput: true,
    autoExplain: true,
    maxUnitsPerScan: 50,
    consents: [],
  },
  github: { clientId: null, appSlug: null, usingOwnApp: false, login: null },
  daily: { enabled: true },
};

test("settings parse, and refuse unknown fields", () => {
  assert.equal(settings.safeParse(firstRun).success, true);
  assert.equal(settings.safeParse({ ...firstRun, telemetry: false }).success, false);
  const ai = { ...firstRun.ai, apiKey: "sk-x" };
  assert.equal(settings.safeParse({ ...firstRun, ai }).success, false);
});

test("the unit cap runs from 0 to 1,000", () => {
  const over = { ...firstRun, ai: { ...firstRun.ai, maxUnitsPerScan: MAX_UNITS_PER_SCAN + 1 } };
  assert.equal(settings.safeParse(over).success, false);
});

test("a patch is partial and can't change consents or the login", () => {
  assert.equal(settingsPatch.safeParse({ ai: { provider: "anthropic" } }).success, true);
  assert.equal(settingsPatch.safeParse({}).success, true);
  assert.equal(settingsPatch.safeParse({ ai: { consents: [] } }).success, false);
  assert.equal(settingsPatch.safeParse({ github: { login: "someone" } }).success, false);
  assert.equal(settingsPatch.safeParse({ ai: { geminiTier: "pro" } }).success, false);
});
