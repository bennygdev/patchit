import type { EnvProfile } from "./env.ts";
import { type LaunchOutcome, launch, type RunnerDeps } from "./launch.ts";
import type { RunLimits } from "./limits.ts";
import type { RunDirs } from "./run-dir.ts";
import { type BinaryCheck, verifyBinary } from "./verify.ts";

// The narrow input from the verified cache: where the binary is, and its pinned binarySha256.
export type ScannerBinary = { readonly path: string; readonly sha256: string };

// DESIGN.md §5.1: stdin carries bytes only in Betterleaks' stdin mode
export type ScannerTool =
  | { readonly tool: "osv-scanner"; readonly osvCacheDir: string }
  | { readonly tool: "betterleaks"; readonly mode: "dir" | "git" }
  | { readonly tool: "betterleaks"; readonly mode: "stdin"; readonly input: Uint8Array }
  | { readonly tool: "zizmor" };

export type ScannerRequest = {
  readonly binary: ScannerBinary;
  readonly tool: ScannerTool;
  readonly args: (dirs: RunDirs) => readonly string[];
  readonly limits: RunLimits;
  readonly signal?: AbortSignal;
};

export type ScannerRun =
  | {
      readonly kind: "refused";
      readonly reason: Exclude<BinaryCheck, { ok: true }>["reason"];
      readonly message: string;
    }
  | LaunchOutcome;

export async function runScanner(
  request: ScannerRequest,
  deps: RunnerDeps = {},
): Promise<ScannerRun> {
  if (request.signal?.aborted) return { kind: "cancelled" };
  const check = await verifyBinary(request.binary.path, request.binary.sha256);
  if (!check.ok) return { kind: "refused", reason: check.reason, message: check.message };
  if (request.signal?.aborted) return { kind: "cancelled" };

  const { tool } = request;
  return launch(
    {
      file: request.binary.path,
      profile: envProfile(tool),
      args: request.args,
      stdin: tool.tool === "betterleaks" && tool.mode === "stdin" ? tool.input : null,
      limits: request.limits,
      signal: request.signal,
    },
    deps,
  );
}

function envProfile(tool: ScannerTool): EnvProfile {
  switch (tool.tool) {
    case "osv-scanner":
      return { kind: "osv-scanner", osvCacheDir: tool.osvCacheDir };
    case "betterleaks":
      return { kind: "betterleaks", gitHistory: tool.mode === "git" };
    case "zizmor":
      return { kind: "zizmor" };
  }
}
