export const API_ORIGIN = "https://api.github.com";
export const MAX_REF_LENGTH = 255;

// DESIGN.md §6.6: names are checked before they go into a URL, and are never dot segments
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const REF_SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export function isOwner(value: string): boolean {
  return OWNER.test(value);
}

export function isRepoName(value: string): boolean {
  return REPO.test(value) && value !== "." && value !== "..";
}

// Branches and tags as git allows them, narrowed: no "..", no leading dot, no ".lock"
export function isRef(value: string): boolean {
  if (value.length < 1 || value.length > MAX_REF_LENGTH || value.includes("..")) return false;
  return value
    .split("/")
    .every(
      (segment) =>
        REF_SEGMENT.test(segment) && !segment.endsWith(".") && !segment.endsWith(".lock"),
    );
}

export function isSha(value: string): boolean {
  return SHA.test(value);
}

export function apiUrl(segments: readonly string[], query: Record<string, string> = {}): string {
  const path = `/${segments.map((segment) => encodeURIComponent(segment)).join("/")}`;
  const url = new URL(`${API_ORIGIN}${path}`);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  if (url.pathname !== path) throw new Error("A GitHub API path changed while being parsed.");
  return url.href;
}
