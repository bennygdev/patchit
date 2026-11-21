import { copyFile, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolName } from "@patchit/core/scanners/install/pins";
import { type BumpDeps, type Mode, runBumpPins } from "../../src/run.ts";
import {
  addRelease,
  type FakeWorld,
  fakeApi,
  fakeDownload,
  fakeVerifierPins,
  NOW,
  newWorld,
} from "./fake-github.ts";
import { FAKE_GH, fakeRun } from "./fake-verifiers.ts";

export const COMMITTED_PINS = new URL("../../../../core/src/scanners/pins.json", import.meta.url);
export const FAKE_TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyzAB";

export type Harness = {
  world: FakeWorld;
  pinsPath: string;
  tempRoot: string;
  lines: string[];
  bump: (mode?: Mode, tools?: ToolName[], overrides?: Partial<BumpDeps>) => Promise<number>;
  pinsText: () => Promise<string>;
  leftovers: () => Promise<string[]>;
  output: () => string;
  dispose: () => Promise<void>;
};

// Newer releases of all three tools, 10 days old, on top of the committed pins
export function newerReleases(world: FakeWorld): void {
  addRelease(world, "osv-scanner", "v2.8.0", { immutable: false });
  addRelease(world, "betterleaks", "v1.11.0");
  addRelease(world, "zizmor", "v1.33.0");
}

export async function harness(world: FakeWorld = newWorld()): Promise<Harness> {
  const base = await mkdtemp(join(tmpdir(), "bump-pins-test-"));
  const tempRoot = join(base, "tmp");
  await mkdir(tempRoot);
  const pinsPath = join(base, "pins.json");
  await copyFile(COMMITTED_PINS, pinsPath);
  const lines: string[] = [];
  const deps: BumpDeps = {
    github: { api: fakeApi(world), token: null },
    download: fakeDownload(world),
    run: fakeRun(world),
    now: () => NOW,
    env: {
      SystemRoot: "C:\\Windows",
      GH_TOKEN: FAKE_TOKEN,
      AWS_SECRET_ACCESS_KEY: "not-for-verifiers",
    },
    secrets: [FAKE_TOKEN],
    cacheDirs: [],
    tempRoot,
    platform: "linux-x64",
    gh: FAKE_GH,
    log: (line) => lines.push(line),
    verifierPins: fakeVerifierPins(world),
  };
  return {
    world,
    pinsPath,
    tempRoot,
    lines,
    bump: (mode = "bump", tools = ["osv-scanner", "betterleaks", "zizmor"], overrides = {}) =>
      runBumpPins({ mode, tools, pinsPath }, { ...deps, ...overrides }),
    pinsText: () => readFile(pinsPath, "utf8"),
    leftovers: () => readdir(tempRoot),
    output: () => lines.join("\n"),
    dispose: () => rm(base, { recursive: true, force: true }),
  };
}
