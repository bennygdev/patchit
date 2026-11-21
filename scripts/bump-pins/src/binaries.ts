import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extractTarGzEntry } from "@patchit/core/scanners/install/extract-tar";
import { extractZipEntry } from "@patchit/core/scanners/install/extract-zip";
import { UNCOMPRESSED_FACTOR, UNCOMPRESSED_MAX } from "@patchit/core/scanners/install/install";
import type { PlatformName, PlatformPin } from "@patchit/core/scanners/install/pins";
import { type Log, type Outcome, ok, passed, refused } from "./checks.ts";
import type { Downloaded } from "./downloads.ts";
import type { PlannedRelease } from "./release-rules.ts";

export type PlatformPins = Partial<Record<PlatformName, PlatformPin>>;

// DESIGN.md §4.4: the same extractors and cap the app uses, so binarySha256 is what it will check
export async function pinBinaries(
  plan: PlannedRelease,
  files: Downloaded,
  log: Log,
): Promise<Outcome<PlatformPins>> {
  const pins: PlatformPins = {};
  for (const [platform, spec] of plan.platforms) {
    const file = files.get(spec.asset);
    if (file === undefined) throw new Error(`${spec.asset} wasn't downloaded`);
    const common = { asset: spec.asset, size: file.size, sha256: file.sha256 };
    if (spec.archive === "none") {
      pins[platform] = { ...common, archive: "none", entry: null, binarySha256: file.sha256 };
      continue;
    }
    const archive = await readFile(file.path);
    const cap = Math.min(UNCOMPRESSED_FACTOR * file.size, UNCOMPRESSED_MAX);
    const extracted =
      spec.archive === "tar.gz"
        ? await extractTarGzEntry(archive, spec.entry, cap)
        : extractZipEntry(archive, spec.entry, cap);
    if (!extracted.ok) {
      return refused("binary", `${spec.asset}: ${extracted.message} (${extracted.code})`);
    }
    const binarySha256 = createHash("sha256").update(extracted.bytes).digest("hex");
    pins[platform] = { ...common, archive: spec.archive, entry: spec.entry, binarySha256 };
  }
  passed(
    log,
    "binary",
    `${plan.platforms.length} binaries extracted with patchit's own extractors and hashed`,
  );
  return ok(pins);
}
