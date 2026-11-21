import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ScannerHealth, ScannerState } from "@patchit/core/scanners/install/doctor";
import { TOOL_NAMES, type ToolName } from "@patchit/core/scanners/install/pins";
import { installMissingScanners } from "./first-run.ts";

type States = Readonly<Record<ToolName, ScannerState>>;

function health(states: States): { platform: string; scanners: ScannerHealth[] } {
  const scanners = TOOL_NAMES.map((tool) => ({
    tool,
    version: "v1.0.0",
    state: states[tool],
    message: states[tool] === "not_available" ? `No ${tool} build for Windows on Arm.` : null,
  }));
  return { platform: "win-arm64", scanners };
}

function fakeScanners(installable: boolean, before: States, after: States) {
  let installs = 0;
  const scanners = {
    installable,
    doctor: async () => health(installs === 0 ? before : after),
    ensureInstalled: async () => {
      installs += 1;
    },
  };
  return { scanners, installs: () => installs };
}

async function run(fake: ReturnType<typeof fakeScanners>): Promise<string[]> {
  const lines: string[] = [];
  await installMissingScanners(fake.scanners, (line) => lines.push(line));
  return lines;
}

const missing: States = { "osv-scanner": "not_installed", betterleaks: "failed", zizmor: "ok" };
const allOk: States = { "osv-scanner": "ok", betterleaks: "ok", zizmor: "ok" };

describe("installing scanners at start-up", () => {
  test("installs what's missing and says each one was verified", async () => {
    const fake = fakeScanners(true, missing, allOk);
    const lines = await run(fake);
    assert.equal(fake.installs(), 1);
    assert.match(lines[0] ?? "", /osv-scanner v1\.0\.0, betterleaks v1\.0\.0\. This happens once/);
    assert.equal(lines.filter((l) => l.includes("SHA-256 matches its pin")).length, 2);
    assert.equal(lines.at(-1), "Scanners ready.");
  });

  test("skips a tool with no build, with a notice, and installs the rest", async () => {
    const before: States = {
      "osv-scanner": "not_installed",
      betterleaks: "ok",
      zizmor: "not_available",
    };
    const after: States = { ...before, "osv-scanner": "ok" };
    const lines = await run(fakeScanners(true, before, after));
    assert.equal(lines[0], "Skipping zizmor: No zizmor build for Windows on Arm.");
    assert.ok(!lines.some((l) => l.includes("zizmor v1")));
  });

  test("says when an install didn't work, and stays quiet when nothing is missing", async () => {
    const failed = await run(fakeScanners(true, missing, { ...missing, betterleaks: "ok" }));
    assert.match(failed.at(-1) ?? "", /Reinstall scanners in Settings/);
    const ready = fakeScanners(true, allOk, allOk);
    assert.deepEqual(await run(ready), []);
    assert.equal(ready.installs(), 0);
  });

  test("never installs where scanners are fixed (Docker)", async () => {
    const fake = fakeScanners(false, missing, allOk);
    assert.deepEqual(await run(fake), []);
    assert.equal(fake.installs(), 0);
  });
});
