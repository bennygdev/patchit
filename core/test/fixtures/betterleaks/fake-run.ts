import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { binaryPath } from "../../../src/scanners/install/cache.ts";
import type { Pins, PlatformName } from "../../../src/scanners/install/pins.ts";
import { createRunDir, removeRunDir } from "../../../src/scanners/run/run-dir.ts";
import type { ScannerRequest, ScannerRun } from "../../../src/scanners/run/scanner.ts";
import { testPins } from "../install/test-pins.ts";

export const FAKE_PLATFORM: PlatformName = "linux-x64";

export type FakeInstall = {
  readonly pins: Pins;
  readonly platform: PlatformName;
  readonly scannersDir: string;
  readonly cleanup: () => Promise<void>;
};

// A stand-in binary that verifies against its own pins; tests inject `run`, so it never runs
export async function fakeInstall(): Promise<FakeInstall> {
  const root = await mkdtemp(join(tmpdir(), "patchit-test-bl-"));
  const binary = Buffer.from("not a real betterleaks");
  const asset = {
    asset: "fake.tar.gz",
    bytes: binary,
    archive: "none" as const,
    entry: null,
    binary,
  };
  const pins = testPins({ betterleaks: { [FAKE_PLATFORM]: asset } });
  const scannersDir = join(root, "scanners");
  const path = binaryPath(
    scannersDir,
    "betterleaks",
    pins.tools.betterleaks.version,
    FAKE_PLATFORM,
  );
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, binary);
  return {
    pins,
    platform: FAKE_PLATFORM,
    scannersDir,
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

export type FakeOutcome = {
  readonly exitCode: number | null;
  readonly report: Uint8Array | null;
  readonly timedOut?: boolean;
};

export type Recorded = {
  args: string[];
  config: string;
  stdin: Uint8Array | null;
  requests: number;
};

// Builds the real arguments in a real run dir (so the config file is written), then answers
export function fakeRun(outcome: FakeOutcome, recorded: Recorded = emptyRecord()) {
  const run = async (request: ScannerRequest): Promise<ScannerRun> => {
    recorded.requests++;
    const dirs = await createRunDir(tmpdir());
    try {
      recorded.args = [...request.args(dirs)];
      recorded.config = await readFile(join(dirs.root, "betterleaks-config.toml"), "utf8");
      recorded.stdin =
        request.tool.tool === "betterleaks" && request.tool.mode === "stdin"
          ? request.tool.input
          : null;
    } finally {
      await removeRunDir(dirs.root);
    }
    const stderr = new Uint8Array();
    return {
      kind: "ran",
      result: {
        exitCode: outcome.exitCode,
        signal: null,
        stdout: new Uint8Array(),
        stderr,
        stderrTail: "",
        timedOut: outcome.timedOut ?? false,
        capExceeded: false,
        durationMs: 1,
      },
      report:
        outcome.report === null ? { state: "missing" } : { state: "read", bytes: outcome.report },
    };
  };
  return { run, recorded };
}

export function emptyRecord(): Recorded {
  return { args: [], config: "", stdin: null, requests: 0 };
}

export const sha256Of = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");
