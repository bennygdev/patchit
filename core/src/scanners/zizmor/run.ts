import { type Pins, type PlatformName, platformPinFor } from "../install/pins.ts";
import { verifyInstalled } from "../install/verify.ts";
import type { RunnerDeps } from "../run/launch.ts";
import { RUN_LIMITS } from "../run/limits.ts";
import { runScanner } from "../run/scanner.ts";
import { scanRootOf, zizmorArgs } from "./args.ts";
import type { ListInputs } from "./not-parsed.ts";
import { readZizmorRun, type ZizmorLane } from "./read.ts";

export type ZizmorRequest = {
  readonly pins: Pins;
  readonly platform: PlatformName | null;
  readonly scannersDir: string;
  readonly scanRoot: string;
  readonly signal?: AbortSignal;
  readonly runner?: RunnerDeps;
  readonly hostPlatform?: NodeJS.Platform;
  readonly listInputs?: ListInputs;
};

// DESIGN.md §5.1, §5.7 and §5.8: verified binary, locked-down runner, then the reader
export async function runZizmor(req: ZizmorRequest): Promise<ZizmorLane> {
  const hostPlatform = req.hostPlatform ?? process.platform;
  const root = scanRootOf(req.scanRoot, hostPlatform);
  if (!root.ok) {
    return {
      state: "failed",
      failure: "patchit_bug",
      message: "patchit gave zizmor a bad scan folder: a patchit bug, please report it",
      action: null,
    };
  }

  const installed = await verifyInstalled({ ...req, tool: "zizmor" });
  if (installed.state === "not_available") {
    return {
      state: "not_checked",
      reason: installed.message,
      notParsed: { paths: [], unnamed: 0 },
      nothingToScan: false,
    };
  }
  if (installed.state !== "ok") {
    return { state: "failed", failure: "refused", message: installed.message, action: "reinstall" };
  }
  // verifyInstalled found the pin, so this is only for the type
  const sha256 = platformPinFor(req.pins, "zizmor", req.platform)?.binarySha256 ?? "";

  const run = await runScanner(
    {
      binary: { path: installed.path, sha256 },
      tool: { tool: "zizmor" },
      args: () => zizmorArgs(root.value),
      limits: RUN_LIMITS.zizmor,
      signal: req.signal,
    },
    req.runner,
  );
  switch (run.kind) {
    case "cancelled":
      return { state: "cancelled" };
    case "refused":
      return { state: "failed", failure: "refused", message: run.message, action: "reinstall" };
    case "start_failed":
      return { state: "failed", failure: "start_failed", message: run.message, action: "retry" };
    case "ran":
      return readZizmorRun(run, {
        scanRoot: root.value,
        platform: hostPlatform,
        version: req.pins.tools.zizmor.version,
        listInputs: req.listInputs,
      });
  }
}
