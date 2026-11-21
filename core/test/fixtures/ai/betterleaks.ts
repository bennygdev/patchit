import type { Redactor } from "../../../src/ai/redact-pass.ts";
import { redactWithBetterleaks } from "../../../src/scanners/betterleaks/redact.ts";
import type { ScannerRequest, ScannerRun } from "../../../src/scanners/run/scanner.ts";
import { type FakeInstall, fakeInstall } from "../betterleaks/fake-run.ts";

const GITHUB_PAT = /ghp_[A-Za-z0-9]{36}/;
const LEAKS_EXIT = 3;

export type StdinScanner = {
  readonly redact: Redactor;
  // Every text Betterleaks was given, decoded, so tests can check what it saw
  readonly inputs: string[];
  readonly cleanup: () => Promise<void>;
  // Makes the next runs fail like a crashed or missing Betterleaks
  fail: "none" | "crash" | "missing";
};

function hit(line: number): Record<string, unknown> {
  return {
    RuleID: "github-pat",
    Description: "Uncovered a GitHub Personal Access Token.",
    StartLine: line,
    EndLine: line,
    StartColumn: 1,
    EndColumn: 40,
    Match: "REDACTED",
    Secret: "REDACTED",
    File: "",
    Commit: "",
    Date: "",
  };
}

// The real redactWithBetterleaks over a fake run that flags each line holding a GitHub PAT
export async function stdinScanner(): Promise<StdinScanner> {
  const install: FakeInstall = await fakeInstall();
  const inputs: string[] = [];
  const scanner: StdinScanner = {
    inputs,
    fail: "none",
    cleanup: install.cleanup,
    redact: async (text) => {
      const run = async (request: ScannerRequest): Promise<ScannerRun> => {
        const tool = request.tool;
        const input = tool.tool === "betterleaks" && tool.mode === "stdin" ? tool.input : null;
        const decoded = new TextDecoder().decode(input ?? new Uint8Array());
        inputs.push(decoded);
        const hits = decoded
          .split("\n")
          .flatMap((line, i) => (GITHUB_PAT.test(line) ? [hit(i + 1)] : []));
        const exitCode = scanner.fail === "crash" ? 2 : hits.length > 0 ? LEAKS_EXIT : 0;
        return {
          kind: "ran",
          result: {
            exitCode,
            signal: null,
            stdout: new Uint8Array(),
            stderr: new Uint8Array(),
            stderrTail: "",
            timedOut: false,
            capExceeded: false,
            durationMs: 1,
          },
          report: { state: "read", bytes: new TextEncoder().encode(JSON.stringify(hits)) },
        };
      };
      const platform = scanner.fail === "missing" ? null : install.platform;
      return redactWithBetterleaks(text, {
        pins: install.pins,
        platform,
        scannersDir: install.scannersDir,
        run,
      });
    },
  };
  return scanner;
}
