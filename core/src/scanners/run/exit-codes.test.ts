import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  BETTERLEAKS_LEAKS_EXIT,
  classifyBetterleaks,
  classifyOsv,
  classifyZizmor,
  type ExitOutcome,
} from "./exit-codes.ts";
import type { Ran } from "./launch.ts";
import type { RunResult } from "./process.ts";
import type { ReportRead } from "./report.ts";

const READ: ReportRead = { state: "read", bytes: Buffer.from("[]") };

function ran(result: Partial<RunResult>, report: ReportRead | null = null): Ran {
  const base: RunResult = {
    exitCode: 0,
    signal: null,
    stdout: new Uint8Array(),
    stderr: new Uint8Array(),
    stderrTail: "",
    timedOut: false,
    capExceeded: false,
    durationMs: 1,
  };
  return { result: { ...base, ...result }, report };
}

const failed = (failure: string, message: string, keepReport = false): ExitOutcome =>
  ({ kind: "failed", failure, message, keepReport }) as ExitOutcome;
const exitCode = (code: number, report: ReportRead | null = null) =>
  ran({ exitCode: code }, report);

describe("every tool", () => {
  const tools = [classifyOsv, classifyBetterleaks, classifyZizmor];

  test("a timeout, a crossed cap or a signal fails the lane whatever the exit code", () => {
    for (const classify of tools) {
      // Windows reports a killed child as exit 1, which OSV-Scanner uses for findings.
      assert.equal(classify(ran({ exitCode: 1, timedOut: true }, READ)).kind, "failed");
      assert.deepEqual(
        classify(ran({ exitCode: 1, capExceeded: true }, READ)),
        failed("output_too_large", "output too large"),
      );
      const signalled = classify(ran({ exitCode: null, signal: "SIGKILL" }, READ));
      assert.equal(signalled.kind === "failed" && signalled.failure, "killed");
      const silent = classify(ran({ exitCode: null }, READ));
      assert.equal(silent.kind === "failed" && silent.failure, "killed");
    }
  });
});

describe("OSV-Scanner's table", () => {
  test("maps 0, 1, 128 and 127", () => {
    assert.deepEqual(classifyOsv(exitCode(0)), { kind: "ok" });
    assert.deepEqual(classifyOsv(exitCode(1)), { kind: "findings", highest: null });
    assert.deepEqual(classifyOsv(exitCode(128)), {
      kind: "not_checked",
      reason: "no lockfiles or manifests found",
    });
    const stderr = Buffer.from("crates.io: No offline version of the OSV database is available\n");
    assert.deepEqual(
      classifyOsv(ran({ exitCode: 127, stderr })),
      failed("offline_db_missing", "offline database missing"),
    );
    assert.deepEqual(
      classifyOsv(exitCode(127)),
      failed("exit_code", "OSV-Scanner failed (exit code 127)"),
    );
  });

  test("anything else fails", () => {
    for (const code of [2, 126, 129, 255]) {
      assert.deepEqual(
        classifyOsv(exitCode(code)),
        failed("exit_code", `OSV-Scanner failed (exit code ${code})`),
      );
    }
  });
});

describe("Betterleaks' table, with --exit-code=3", () => {
  test("0 and 3 are done only with a report", () => {
    assert.equal(BETTERLEAKS_LEAKS_EXIT, 3);
    assert.deepEqual(classifyBetterleaks(exitCode(0, READ)), { kind: "ok" });
    assert.deepEqual(classifyBetterleaks(exitCode(3, READ)), { kind: "findings", highest: null });
    const noReport = failed("no_report", "Betterleaks finished without a readable report");
    for (const report of [null, { state: "missing" }, { state: "unreadable" }] as const) {
      assert.deepEqual(classifyBetterleaks(exitCode(3, report)), noReport);
    }
    assert.deepEqual(
      classifyBetterleaks(exitCode(0, { state: "too_large" })),
      failed("output_too_large", "output too large"),
    );
  });

  test("1 fails, keeping a written report's findings; 126 is our bug", () => {
    const one = "Betterleaks failed (exit code 1)";
    assert.deepEqual(classifyBetterleaks(exitCode(1, READ)), failed("exit_code", one, true));
    assert.deepEqual(
      classifyBetterleaks(exitCode(1, { state: "missing" })),
      failed("exit_code", one),
    );
    const bug = classifyBetterleaks(exitCode(126, READ));
    assert.equal(bug.kind === "failed" && bug.failure, "patchit_bug");
    for (const code of [2, 127, 255]) {
      assert.equal(classifyBetterleaks(exitCode(code, READ)).kind, "failed");
    }
  });
});

describe("zizmor's table", () => {
  test("maps 0, 11 to 14 by severity, 3, 1 and 2", () => {
    assert.deepEqual(classifyZizmor(exitCode(0)), { kind: "ok" });
    const severities = ["informational", "low", "medium", "high"];
    for (const [i, highest] of severities.entries()) {
      assert.deepEqual(classifyZizmor(exitCode(11 + i)), { kind: "findings", highest });
    }
    assert.deepEqual(classifyZizmor(exitCode(3)), {
      kind: "not_checked",
      reason: "no workflows, actions, Dependabot or pre-commit files",
    });
    assert.deepEqual(
      classifyZizmor(exitCode(1)),
      failed("exit_code", "zizmor failed (exit code 1)"),
    );
    const bug = classifyZizmor(exitCode(2));
    assert.equal(bug.kind === "failed" && bug.failure, "patchit_bug");
  });

  test("anything else fails, including the old code 10", () => {
    for (const code of [10, 15, 127]) {
      assert.deepEqual(
        classifyZizmor(exitCode(code)),
        failed("exit_code", `zizmor failed (exit code ${code})`),
      );
    }
  });
});
