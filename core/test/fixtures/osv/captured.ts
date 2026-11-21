import { readFile } from "node:fs/promises";
import type { Ran } from "../../../src/scanners/run/launch.ts";
import type { RunResult } from "../../../src/scanners/run/process.ts";

// Real OSV-Scanner v2.7.1 output (advisory text from OSV.dev), captured on Windows through the
// runner, with the scan root rewritten to /scan-root. "win32" puts the Windows form back.
export type Flavour = "posix" | "win32";

export const SCAN_ROOT: Readonly<Record<Flavour, string>> = {
  posix: "/scan-root",
  win32: "C:\\scan-root",
};

const DIR = new URL("./captured/", import.meta.url);
export const SCANNER = { name: "osv-scanner", version: "v2.7.1" };

async function readText(name: string): Promise<string> {
  try {
    return await readFile(new URL(name, DIR), "utf8");
  } catch {
    return "";
  }
}

export async function exitCodeOf(name: string): Promise<number> {
  const codes: Record<string, number> = JSON.parse(await readText("exit-codes.json"));
  const code = codes[name];
  if (code === undefined) throw new Error(`no capture named ${name}`);
  return code;
}

export function toWindows(stdout: string, stderr: string): { stdout: string; stderr: string } {
  return {
    stdout: stdout.replaceAll('"/scan-root/', '"C:/scan-root/'),
    stderr: stderr
      .replace("for root: /", "for root: C:\\")
      .replaceAll(
        /(Scann(?:ed|ing dir)) (\/scan-root\S*)/g,
        (_, verb: string, path: string) => `${verb} C:${path.replaceAll("/", "\\")}`,
      ),
  };
}

export function ranWith(result: Partial<RunResult>): Ran {
  return {
    result: {
      exitCode: 0,
      signal: null,
      stdout: new Uint8Array(),
      stderr: new Uint8Array(),
      stderrTail: "",
      timedOut: false,
      capExceeded: false,
      durationMs: 1,
      ...result,
    },
    report: null,
  };
}

export async function capturedText(name: string, flavour: Flavour = "posix") {
  const stdout = await readText(`${name}.stdout.txt`);
  const stderr = await readText(`${name}.stderr.txt`);
  return flavour === "posix" ? { stdout, stderr } : toWindows(stdout, stderr);
}

export async function capturedRun(name: string, flavour: Flavour = "posix"): Promise<Ran> {
  const text = await capturedText(name, flavour);
  const encoder = new TextEncoder();
  return ranWith({
    exitCode: await exitCodeOf(name),
    stdout: encoder.encode(text.stdout),
    stderr: encoder.encode(text.stderr),
  });
}
