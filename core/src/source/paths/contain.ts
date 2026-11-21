import path from "node:path";

export type PathApi = Pick<typeof path, "resolve" | "sep">;

// DESIGN.md §6.4: after path.resolve, the result must start with root + path.sep
export function isUnder(root: string, candidate: string, api: PathApi = path): boolean {
  const base = api.resolve(root);
  const prefix = base.endsWith(api.sep) ? base : base + api.sep;
  return api.resolve(candidate).startsWith(prefix);
}

export function isAtOrUnder(root: string, candidate: string, api: PathApi = path): boolean {
  return api.resolve(candidate) === api.resolve(root) || isUnder(root, candidate, api);
}

export function resolveUnder(root: string, relative: string, api: PathApi = path): string | null {
  const resolved = api.resolve(root, relative);
  return isUnder(root, resolved, api) ? resolved : null;
}
