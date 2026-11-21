import { type Outcome, ok, refused } from "./checks.ts";
import type { Release, ReleaseAsset } from "./github.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
// DESIGN.md §4.7: a release must be 7 days old; Trivy's malicious release lived about 3 hours
export const MIN_RELEASE_AGE_DAYS = 7;
export const MIN_RELEASE_AGE_MS = MIN_RELEASE_AGE_DAYS * DAY_MS;

const STABLE_TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

type Version = readonly [number, number, number];

export function parseStableTag(tag: string): Version | null {
  const match = STABLE_TAG.exec(tag);
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareVersions(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function compareTags(a: string, b: string): number {
  const left = parseStableTag(a);
  const right = parseStableTag(b);
  if (left === null || right === null) throw new Error("compareTags needs stable tags");
  return compareVersions(left, right);
}

// Drafts, pre-releases and pre-release tags such as v2.0.0-rc.9 never count
export function stableProblem(release: Release): string | null {
  if (release.draft) return `${release.tag_name} is a draft`;
  if (release.prerelease) return `${release.tag_name} is a pre-release`;
  if (parseStableTag(release.tag_name) === null) return "its tag isn't a stable vX.Y.Z version";
  if (release.published_at === null) return `${release.tag_name} isn't published`;
  return null;
}

export function ageMs(time: string, now: Date): number {
  return now.getTime() - Date.parse(time);
}

function days(ms: number): string {
  return `${Math.floor(ms / DAY_MS)} days`;
}

function eligibleFrom(time: string): string {
  return new Date(Date.parse(time) + MIN_RELEASE_AGE_MS).toISOString();
}

// The release and every asset it uses must be old enough: a mutable release's assets can change
export function checkAge(
  release: Release,
  assets: readonly ReleaseAsset[],
  now: Date,
): Outcome<string> {
  const published = release.published_at;
  if (published === null) return refused("age", `${release.tag_name} isn't published.`);
  const age = ageMs(published, now);
  if (!(age >= MIN_RELEASE_AGE_MS)) {
    const message = `${release.tag_name} was published ${days(Math.max(age, 0))} ago; pins need ${MIN_RELEASE_AGE_DAYS} (eligible from ${eligibleFrom(published)}).`;
    return refused("age", message);
  }
  for (const asset of assets) {
    const newest = Date.parse(asset.updated_at) > Date.parse(asset.created_at);
    const changed = newest ? asset.updated_at : asset.created_at;
    if (!(ageMs(changed, now) >= MIN_RELEASE_AGE_MS)) {
      const message = `${asset.name} was uploaded or changed ${days(Math.max(ageMs(changed, now), 0))} ago; pins need ${MIN_RELEASE_AGE_DAYS} (eligible from ${eligibleFrom(changed)}).`;
      return refused("age", message);
    }
  }
  return ok(
    `${release.tag_name} published ${published}, ${days(age)} ago (needs ${MIN_RELEASE_AGE_DAYS})`,
  );
}

export type Picked = { release: Release; tooFresh: Release[] };

// The highest stable version at least 7 days old, so a later backport can't pull a pin down
export function pickRelease(releases: readonly Release[], now: Date): Outcome<Picked> {
  const stable = releases.filter((release) => stableProblem(release) === null);
  const oldEnough = (release: Release) =>
    release.published_at !== null && ageMs(release.published_at, now) >= MIN_RELEASE_AGE_MS;
  const eligible = stable.filter(oldEnough);
  const best = eligible.reduce<Release | null>(
    (top, release) =>
      top === null || compareTags(release.tag_name, top.tag_name) > 0 ? release : top,
    null,
  );
  if (best === null) {
    const newest = stable
      .map((release) => release.tag_name)
      .sort(compareTags)
      .at(-1);
    const detail = newest === undefined ? "none is stable" : `the newest stable is ${newest}`;
    return refused("age", `No stable release is ${MIN_RELEASE_AGE_DAYS} days old yet (${detail}).`);
  }
  const tooFresh = stable.filter(
    (release) => !oldEnough(release) && compareTags(release.tag_name, best.tag_name) > 0,
  );
  return ok({ release: best, tooFresh });
}
