import { readFile } from "node:fs/promises";
import { compareChannels, compareDigest, parseChecksums } from "./channels.ts";
import { type Log, type Outcome, ok, passed } from "./checks.ts";
import { type Obtained, obtainFile } from "./files.ts";
import { githubSha256 } from "./github.ts";
import type { PlannedRelease } from "./release-rules.ts";
import type { ToolSpec } from "./tools.ts";

export type DownloadDeps = {
  readonly download: typeof fetch;
  readonly cacheDirs: readonly string[];
  readonly log: Log;
};

export type Downloaded = Map<string, Obtained>;

type Fetched = { file: Obtained; github: string | null };

async function fetchOne(
  spec: ToolSpec,
  plan: PlannedRelease,
  name: string,
  dir: string,
  deps: DownloadDeps,
): Promise<Outcome<Fetched>> {
  const asset = plan.assets.get(name);
  if (asset === undefined) throw new Error(`${name} wasn't planned`);
  const github = githubSha256(asset);
  const got = await obtainFile({
    download: deps.download,
    url: `https://github.com/${spec.repo}/releases/download/${plan.release.tag_name}/${name}`,
    name,
    size: asset.size,
    expectedSha256: github,
    dir,
    cacheDirs: deps.cacheDirs,
  });
  return got.ok ? ok({ file: got.value, github }) : got;
}

// DESIGN.md §4.2: every file is hashed here first, then held to GitHub's digest and the project's
export async function downloadRelease(
  spec: ToolSpec,
  plan: PlannedRelease,
  dir: string,
  deps: DownloadDeps,
): Promise<Outcome<Downloaded>> {
  const files: Downloaded = new Map();
  for (const name of plan.metadata) {
    const got = await fetchOne(spec, plan, name, dir, deps);
    if (!got.ok) return got;
    const digest = compareDigest(name, got.value.file.sha256, got.value.github);
    if (!digest.ok) return digest;
    files.set(name, got.value.file);
  }

  let sums: Map<string, string> | null = null;
  const sumsFile = spec.checksums === null ? undefined : files.get(spec.checksums);
  if (spec.checksums !== null) {
    if (sumsFile === undefined) throw new Error("the checksums file wasn't downloaded");
    const parsed = parseChecksums(await readFile(sumsFile.path, "utf8"), spec.checksums);
    if (!parsed.ok) return parsed;
    sums = parsed.value;
  }

  for (const [, platform] of plan.platforms) {
    const name = platform.asset;
    const got = await fetchOne(spec, plan, name, dir, deps);
    if (!got.ok) return got;
    const local = got.value.file.sha256;
    const checked =
      sums === null || spec.checksums === null
        ? compareDigest(name, local, got.value.github)
        : compareChannels({
            name,
            local,
            github: got.value.github,
            project: sums.get(name) ?? null,
            projectLabel: spec.checksums,
          });
    if (!checked.ok) return checked;
    files.set(name, got.value.file);
  }

  const cached = [...files.values()].filter((file) => file.fromCache).length;
  const from = cached > 0 ? ` (${cached} from the local cache, hash-checked the same way)` : "";
  passed(deps.log, "local-hash", `${files.size} files downloaded and hashed${from}`);
  const channels = sums === null ? "GitHub's digest" : `GitHub's digest and ${spec.checksums}`;
  passed(deps.log, "github-digest", `every file matches ${channels}`);
  if (sums !== null) {
    passed(deps.log, "project-sha256", `every platform asset matches ${spec.checksums}`);
  }
  return ok(files);
}
