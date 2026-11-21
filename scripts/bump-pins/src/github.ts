import { findNetError } from "@patchit/core/net/errors";
import { z } from "zod";
import { type CheckFailure, errored, type Outcome, ok, refused } from "./checks.ts";

const assetSchema = z.object({
  name: z.string(),
  size: z.number().int().nonnegative(),
  state: z.string(),
  digest: z.string().nullable().optional(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
});

const releaseSchema = z.object({
  tag_name: z.string(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  // Missing counts as mutable, so a tool that needs immutability fails closed
  immutable: z.boolean().default(false),
  published_at: z.iso.datetime().nullable(),
  assets: z.array(assetSchema),
});

export type ReleaseAsset = z.infer<typeof assetSchema>;
export type Release = z.infer<typeof releaseSchema>;

export type GithubDeps = {
  readonly api: typeof fetch;
  readonly token: string | null;
};

export const RELEASES_PER_PAGE = 100;
const API = "https://api.github.com";

export function listReleases(deps: GithubDeps, repo: string): Promise<Outcome<Release[]>> {
  const url = `${API}/repos/${repo}/releases?per_page=${RELEASES_PER_PAGE}`;
  return getJson(deps, url, `${repo}'s releases`, z.array(releaseSchema));
}

export function releaseByTag(
  deps: GithubDeps,
  repo: string,
  tag: string,
): Promise<Outcome<Release>> {
  const url = `${API}/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`;
  return getJson(deps, url, `${repo} ${tag}`, releaseSchema);
}

async function getJson<T>(
  deps: GithubDeps,
  url: string,
  what: string,
  schema: z.ZodType<T>,
): Promise<Outcome<T>> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
  };
  if (deps.token !== null) headers.authorization = `Bearer ${deps.token}`;
  let body: unknown;
  try {
    const response = await deps.api(url, { headers });
    if (response.status === 404) {
      await response.body?.cancel();
      return refused("release", `GitHub has no release for ${what}.`);
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      return statusFailure(response.status, what);
    }
    body = await response.json();
  } catch (error) {
    return networkFailure(error, what);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return errored("release", `GitHub's answer for ${what} isn't the expected shape.`);
  }
  return ok(parsed.data);
}

function statusFailure(status: number, what: string): CheckFailure {
  const hint =
    status === 403 || status === 429
      ? " GitHub may be rate limiting: set GH_TOKEN and try again."
      : "";
  return errored("release", `GitHub answered HTTP ${status} for ${what}.${hint}`);
}

function networkFailure(error: unknown, what: string): CheckFailure {
  const net = findNetError(error);
  const reason = net === null ? "the request failed" : net.message;
  return errored("release", `Couldn't read ${what} from GitHub (${reason}).`);
}

// GitHub's own SHA-256 for an asset, which it computes on upload
export function githubSha256(asset: ReleaseAsset): string | null {
  const match = /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? "");
  return match?.[1] ?? null;
}
