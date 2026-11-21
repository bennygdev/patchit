import { createHash } from "node:crypto";
import type { Result } from "./result.ts";
import { REDACTED } from "./schema.ts";

export type FingerprintInput =
  | {
      kind: "package";
      ecosystem: string;
      name: string;
      version: string;
      path: string;
      primaryId: string;
    }
  | { kind: "secret"; ruleId: string; path: string; redactedMatch: string; occurrence: number }
  | { kind: "workflow"; ruleId: string; path: string; anchor: string };

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

// Relative, POSIX, NFC, never climbing out (DESIGN.md §3.1)
export function isScanPath(path: string): boolean {
  if (path === "" || path.includes("\\") || path.includes("\0")) return false;
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return false;
  if (path.normalize("NFC") !== path) return false;
  return path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

// DESIGN.md §3.2: the fixed arrays; no secret, scanner, absolute path or time goes in
export function fingerprintParts(input: FingerprintInput): Result<string[]> {
  if (!isScanPath(input.path))
    return { ok: false, error: "the path isn't relative to the scan root" };
  switch (input.kind) {
    case "package":
      return {
        ok: true,
        value: ["package", input.ecosystem, input.name, input.version, input.path, input.primaryId],
      };
    case "secret":
      if (!input.redactedMatch.includes(REDACTED)) {
        return { ok: false, error: "the secret's match isn't redacted" };
      }
      if (!Number.isSafeInteger(input.occurrence) || input.occurrence < 0) {
        return { ok: false, error: "the occurrence isn't a whole number" };
      }
      return {
        ok: true,
        value: ["secret", input.ruleId, input.path, input.redactedMatch, String(input.occurrence)],
      };
    case "workflow":
      return { ok: true, value: ["workflow", input.ruleId, input.path, input.anchor] };
  }
}

export function fingerprintOf(input: FingerprintInput): Result<string> {
  const parts = fingerprintParts(input);
  return parts.ok ? { ok: true, value: sha256Hex(JSON.stringify(parts.value)) } : parts;
}

const codePointOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function sortCodePoints(values: Iterable<string>): string[] {
  return [...values].sort(codePointOrder);
}

// DESIGN.md §3.2: a MAL- record wins, else the lowest record ID by code point
export function primaryIdOf(recordIds: readonly string[]): string | null {
  const sorted = sortCodePoints(new Set(recordIds));
  return sorted.find((id) => id.startsWith("MAL-")) ?? sorted[0] ?? null;
}

// DESIGN.md §3.1: primaryId first, then the other record IDs, then aliases, no repeats
export function packageIds(
  recordIds: readonly string[],
  aliases: readonly string[],
): { primaryId: string; ids: string[] } | null {
  const primaryId = primaryIdOf(recordIds);
  if (primaryId === null) return null;
  const records = sortCodePoints(new Set(recordIds)).filter((id) => id !== primaryId);
  const seen = new Set([primaryId, ...records]);
  const rest = sortCodePoints(new Set(aliases)).filter((id) => !seen.has(id));
  return { primaryId, ids: [primaryId, ...records, ...rest] };
}

export type RouteStep = { Key: string } | { Index: number };

// DESIGN.md §3.2: zizmor's Primary route joined with "/", else the start line
export function workflowAnchor(
  route: readonly RouteStep[] | null,
  startLine: number | null,
): string {
  if (route !== null && route.length > 0) {
    return route.map((step) => ("Key" in step ? step.Key : String(step.Index))).join("/");
  }
  return startLine === null ? "" : String(startLine);
}

export type SecretHit = {
  path: string;
  ruleId: string;
  redactedMatch: string;
  line: number;
  column: number;
  source: string;
};

// DESIGN.md §3.2: 0-based index among same-file, same-rule, same-match hits, by line then column
export function secretOccurrences(hits: readonly SecretHit[]): number[] {
  const order = hits
    .map((hit, index) => ({ hit, index }))
    .sort((a, b) => a.hit.line - b.hit.line || a.hit.column - b.hit.column || a.index - b.index);
  const counters = new Map<string, number>();
  const result = new Array<number>(hits.length).fill(0);
  for (const { hit, index } of order) {
    const key = JSON.stringify([hit.source, hit.path, hit.ruleId, hit.redactedMatch]);
    const next = counters.get(key) ?? 0;
    result[index] = next;
    counters.set(key, next + 1);
  }
  return result;
}
