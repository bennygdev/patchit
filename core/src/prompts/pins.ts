import { API_VERSION } from "../github/rest.ts";
import { safeValue } from "./values.ts";

export type UsesRef = { action: string; ref: string };
export type UsesLine =
  | { kind: "action"; uses: UsesRef }
  | { kind: "image" }
  | { kind: "unreadable" };

const USES = /^\s*(?:-\s+)?uses\s*:\s*(["']?)([^\s"'#]+)\1\s*(?:#.*)?$/;

// A workflow's `uses:` line; the action and ref must pass DESIGN.md §9.7 before any lookup
export function parseUses(line: string): UsesLine {
  const value = USES.exec(line)?.[2];
  if (value === undefined) return { kind: "unreadable" };
  if (value.startsWith("docker://")) return { kind: "image" };
  const at = value.lastIndexOf("@");
  if (at <= 0) return { kind: "unreadable" };
  const action = safeValue("action", value.slice(0, at));
  const ref = safeValue("tag", value.slice(at + 1));
  return action === null || ref === null
    ? { kind: "unreadable" }
    : { kind: "action", uses: { action, ref } };
}

const SHA_MEDIA_TYPE = "application/vnd.github.sha";
const SHA = /^[0-9a-f]{40}$/;

export type ShaLookup = { kind: "found"; sha: string } | { kind: "failed" } | { kind: "cancelled" };

// DESIGN.md §9.5, `github-api`: this media type gets the bare SHA, so no commit is too big
export async function lookupSha(
  fetch: typeof globalThis.fetch,
  token: string | null,
  uses: UsesRef,
  signal?: AbortSignal,
): Promise<ShaLookup> {
  const [owner = "", repo = ""] = uses.action.split("/");
  const ref = uses.ref.split("/").map(encodeURIComponent).join("/");
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${ref}`;
  const headers: Record<string, string> = {
    accept: SHA_MEDIA_TYPE,
    "x-github-api-version": API_VERSION,
  };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  try {
    const response = await fetch(url, { method: "GET", headers, signal: signal ?? null });
    if (response.status !== 200) return { kind: "failed" };
    const sha = (await response.text()).trim();
    return SHA.test(sha) ? { kind: "found", sha } : { kind: "failed" };
  } catch {
    return signal?.aborted === true ? { kind: "cancelled" } : { kind: "failed" };
  }
}
