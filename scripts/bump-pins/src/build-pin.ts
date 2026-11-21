import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { ToolPin } from "@patchit/core/scanners/install/pins";
import { pinBinaries } from "./binaries.ts";
import { type Outcome, ok } from "./checks.ts";
import { type DownloadDeps, downloadRelease } from "./downloads.ts";
import type { Release } from "./github.ts";
import { checkReleaseRules } from "./release-rules.ts";
import { type SignatureDeps, verifySignature } from "./signature-step.ts";
import { expectedIdentity, type ToolSpec } from "./tools.ts";

export type PinDeps = DownloadDeps & SignatureDeps & { readonly now: Date };

// DESIGN.md §4.7: one release through every check, in order, into a pin for review
export async function buildPin(
  spec: ToolSpec,
  release: Release,
  workDir: string,
  deps: PinDeps,
): Promise<Outcome<ToolPin>> {
  const plan = checkReleaseRules(spec, release, deps.now, deps.log);
  if (!plan.ok) return plan;
  const assetsDir = join(workDir, "assets");
  await mkdir(assetsDir, { recursive: true, mode: 0o700 });
  const files = await downloadRelease(spec, plan.value, assetsDir, deps);
  if (!files.ok) return files;
  const identity = expectedIdentity(spec, release.tag_name);
  const signed = await verifySignature(spec, plan.value, files.value, identity, workDir, deps);
  if (!signed.ok) return signed;
  const platforms = await pinBinaries(plan.value, files.value, deps.log);
  if (!platforms.ok) return platforms;
  return ok({
    repo: spec.repo,
    version: release.tag_name,
    publishedAt: plan.value.publishedAt,
    immutable: release.immutable,
    identity,
    platforms: platforms.value,
  });
}
