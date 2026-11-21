import { readFileSync } from "node:fs";

// Captured from v1.10.1 on fake-repo.ts's repository; <ROOT>, <REMOTE> and commits stand in
export type ReportName = "dir-report.json" | "git-report.json" | "stdin-report.json";

export type RawResult = Record<string, unknown>;

export const FIRST_COMMIT = "1111111111111111111111111111111111111111";
export const SECOND_COMMIT = "2222222222222222222222222222222222222222";

// An absolute folder that exists nowhere, in the form each platform's Betterleaks prints
export const FIXTURE_ROOT = process.platform === "win32" ? "C:\\fixture\\root" : "/fixture/root";

export function loadReport(name: ReportName, root: string = FIXTURE_ROOT): RawResult[] {
  const text = readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
  const slashed = root.replaceAll("\\", "/");
  const parsed: unknown = JSON.parse(text.replaceAll("<ROOT>", slashed));
  if (!Array.isArray(parsed)) throw new Error(`${name} isn't an array`);
  return parsed.map((item) => {
    if (typeof item !== "object" || item === null) throw new Error(`${name} holds a non-object`);
    return item as RawResult;
  });
}

export const bytesOf = (value: unknown): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(value));
