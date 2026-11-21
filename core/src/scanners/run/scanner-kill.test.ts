import assert from "node:assert/strict";
import { spawn as nodeSpawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import {
  FAKE_SCANNER,
  isAlive,
  makeTmpRoot,
  nodeBinary,
  runDirsIn,
  testLimits,
  waitUntil,
} from "../../../test/fixtures/run/harness.ts";
import { classifyOsv, classifyZizmor } from "./exit-codes.ts";
import type { SpawnFn } from "./kill.ts";
import type { RunLimits } from "./limits.ts";
import { runScanner, type ScannerBinary, type ScannerRun } from "./scanner.ts";

const tmpRoot = makeTmpRoot();
const scratch = makeTmpRoot();
after(() => {
  for (const dir of [tmpRoot, scratch]) rmSync(dir, { recursive: true, force: true });
});

let spawned = 0;
const countingSpawn: SpawnFn = (file, args, options) => {
  spawned++;
  return nodeSpawn(file, args, options);
};

async function run(
  args: readonly string[],
  limits: RunLimits,
  options: { binary?: ScannerBinary; signal?: AbortSignal; killGraceMs?: number } = {},
): Promise<ScannerRun> {
  const binary = options.binary ?? (await nodeBinary());
  const request = {
    binary,
    tool: { tool: "zizmor" } as const,
    args: () => [FAKE_SCANNER, ...args],
    limits,
    ...(options.signal ? { signal: options.signal } : {}),
  };
  const deps = { tmpRoot, spawn: countingSpawn, killGraceMs: options.killGraceMs ?? 1_000 };
  return runScanner(request, deps);
}

function ran(outcome: ScannerRun) {
  assert.equal(outcome.kind, "ran", JSON.stringify(outcome));
  if (outcome.kind !== "ran") throw new Error("unreachable");
  return outcome;
}

const readPids = (path: string) =>
  JSON.parse(readFileSync(path, "utf8")) as { child: number; grandchild: number };

describe("killing the process tree", () => {
  test("a timeout kills the child and its grandchild", async () => {
    const pidFile = join(scratch, "timeout-pids.json");
    const started = Date.now();
    const outcome = ran(await run(["tree", pidFile], testLimits({ timeoutMs: 3_000 })));
    assert.ok(Date.now() - started < 20_000);
    assert.equal(outcome.result.timedOut, true);
    assert.deepEqual(classifyOsv(outcome).kind, "failed");
    const pids = readPids(pidFile);
    assert.ok(await waitUntil(() => !isAlive(pids.child)), "child still running");
    assert.ok(await waitUntil(() => !isAlive(pids.grandchild)), "grandchild still running");
  });

  test("cancel kills the tree and reports cancelled", async () => {
    const pidFile = join(scratch, "cancel-pids.json");
    const controller = new AbortController();
    const running = run(["tree", pidFile], testLimits(), { signal: controller.signal });
    assert.ok(await waitUntil(() => existsSync(pidFile), 10_000), "fake scanner never started");
    controller.abort();
    assert.deepEqual(await running, { kind: "cancelled" });
    const pids = readPids(pidFile);
    assert.ok(await waitUntil(() => !isAlive(pids.child)), "child still running");
    assert.ok(await waitUntil(() => !isAlive(pids.grandchild)), "grandchild still running");
  });

  test("an already cancelled run never starts", async () => {
    const before = spawned;
    const signal = AbortSignal.abort();
    assert.deepEqual(await run(["exit", "0"], testLimits(), { signal }), { kind: "cancelled" });
    assert.equal(spawned, before);
  });

  test("a process that escaped the tree and holds the pipes can't keep the run waiting", async () => {
    const started = Date.now();
    const limits = testLimits({ timeoutMs: 500 });
    // Its cwd is outside the run dir, which Windows would otherwise keep from being removed.
    const outcome = ran(await run(["escape", "4000", tmpdir()], limits, { killGraceMs: 300 }));
    assert.equal(outcome.result.timedOut, true);
    assert.ok(Date.now() - started < 3_500, `took ${Date.now() - started} ms`);
  });
});

describe("output caps", () => {
  for (const stream of ["stdout", "stderr"] as const) {
    test(`crossing the ${stream} cap cuts the output and kills the child`, async () => {
      const cap = 64 * 1024;
      const limits = testLimits(stream === "stdout" ? { stdoutCap: cap } : { stderrCap: cap });
      const started = Date.now();
      const outcome = ran(await run(["flood", stream, String(cap * 4)], limits));
      assert.ok(Date.now() - started < 20_000, "the child wasn't killed");
      assert.equal(outcome.result.capExceeded, true);
      assert.equal(outcome.result.timedOut, false);
      assert.equal(outcome.result[stream].length, cap);
      assert.deepEqual(classifyZizmor(outcome), {
        kind: "failed",
        failure: "output_too_large",
        message: "output too large",
        keepReport: false,
      });
    });
  }

  test("output exactly at the cap is kept whole", async () => {
    const outcome = ran(
      await run(["exit", "0", "a".repeat(4096)], testLimits({ stdoutCap: 4096 })),
    );
    assert.equal(outcome.result.capExceeded, false);
    assert.equal(outcome.result.exitCode, 0);
    assert.equal(outcome.result.stdout.length, 4096);
  });
});

describe("re-verifying the binary", () => {
  const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

  test("a changed binary is refused before anything is spawned", async () => {
    const path = join(scratch, "scanner-binary");
    writeFileSync(path, "the pinned build");
    const pinned = sha256("the pinned build");
    writeFileSync(path, "a swapped build");
    const before = spawned;
    const outcome = await run(["exit", "0"], testLimits(), { binary: { path, sha256: pinned } });
    assert.deepEqual(outcome, {
      kind: "refused",
      reason: "changed",
      message: "scanner file changed since install",
    });
    assert.equal(spawned, before);
    assert.deepEqual(runDirsIn(tmpRoot), []);
  });

  test("the real binary under a wrong pin is refused too", async () => {
    const { path, sha256: real } = await nodeBinary();
    const wrong = `${real.slice(0, 63)}${real.endsWith("0") ? "1" : "0"}`;
    const outcome = await run(["exit", "0"], testLimits(), { binary: { path, sha256: wrong } });
    assert.equal(outcome.kind === "refused" && outcome.reason, "changed");
  });

  test("a missing binary or a folder is refused", async () => {
    const pin = sha256("anything");
    const missing = await run([], testLimits(), {
      binary: { path: join(scratch, "nope"), sha256: pin },
    });
    assert.equal(missing.kind === "refused" && missing.reason, "missing");
    const folder = await run([], testLimits(), { binary: { path: scratch, sha256: pin } });
    assert.equal(folder.kind === "refused" && folder.reason, "not_a_file");
  });

  test("a relative binary path is a bug, never looked up on PATH", async () => {
    const binary = { path: "node", sha256: sha256("anything") };
    await assert.rejects(run([], testLimits(), { binary }), /absolute/);
  });
});

describe("exit codes", () => {
  test("pass through to the tool's table", async () => {
    const outcome = ran(await run(["exit", "14"], testLimits()));
    assert.equal(outcome.result.exitCode, 14);
    assert.deepEqual(classifyZizmor(outcome), { kind: "findings", highest: "high" });
  });
});
