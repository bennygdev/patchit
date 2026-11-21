import { PLATFORM_NAMES, type PlatformName } from "@patchit/core/scanners/install/pins";
import { type Log, type Outcome, ok, passed, refused } from "./checks.ts";
import type { Release, ReleaseAsset } from "./github.ts";
import { checkAge, stableProblem } from "./select.ts";
import { metadataAssets, type PlatformAsset, type ToolSpec } from "./tools.ts";

export type PlannedRelease = {
  release: Release;
  publishedAt: string;
  platforms: [PlatformName, PlatformAsset][];
  // Every asset this pin needs, by name, as GitHub lists it
  assets: Map<string, ReleaseAsset>;
  metadata: string[];
};

// DESIGN.md §4.7: stable, all assets present, 7 days old, and immutable where the project offers it
export function checkReleaseRules(
  spec: ToolSpec,
  release: Release,
  now: Date,
  log: Log,
): Outcome<PlannedRelease> {
  const unstable = stableProblem(release);
  const publishedAt = release.published_at;
  if (unstable !== null || publishedAt === null) {
    return refused("stable", `Not a stable release: ${unstable ?? "not published"}.`);
  }
  passed(log, "stable", `${release.tag_name} is a published, stable release`);

  const wanted = spec.platforms(release.tag_name);
  const platforms: [PlatformName, PlatformAsset][] = [];
  for (const name of PLATFORM_NAMES) {
    const platform = wanted[name];
    if (platform !== undefined) platforms.push([name, platform]);
  }
  const metadata = metadataAssets(spec);
  const assets = new Map<string, ReleaseAsset>();
  for (const name of [...platforms.map(([, platform]) => platform.asset), ...metadata]) {
    const listed = release.assets.filter((asset) => asset.name === name);
    const asset = listed[0];
    if (asset === undefined) return refused("assets", `${release.tag_name} has no asset ${name}.`);
    if (listed.length > 1) return refused("assets", `${release.tag_name} lists ${name} twice.`);
    if (asset.state !== "uploaded") {
      return refused(
        "assets",
        `${name} isn't fully uploaded (state ${JSON.stringify(asset.state)}).`,
      );
    }
    assets.set(name, asset);
  }
  passed(
    log,
    "assets",
    `${platforms.length} platform assets and ${metadata.length} checksum or signature files listed`,
  );

  const age = checkAge(release, [...assets.values()], now);
  if (!age.ok) return age;
  passed(log, "age", `${age.value}; every asset is as old`);

  const rule = spec.immutable;
  if (rule.required && !release.immutable) {
    return refused(
      "immutable",
      `${release.tag_name} isn't an immutable release, and ${spec.label} requires one.`,
    );
  }
  if (rule.required) passed(log, "immutable", `${release.tag_name} is an immutable release`);
  else if (release.immutable)
    log(`  note    immutable: ${release.tag_name} is immutable now; consider requiring it`);
  else log(`  note    immutable: ${rule.reason}`);

  return ok({ release, publishedAt, platforms, assets, metadata });
}
