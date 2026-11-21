import { PLATFORM_NAMES, type ToolPin } from "@patchit/core/scanners/install/pins";
import type { CheckName } from "./checks.ts";

export type PinChange = { field: string; check: CheckName; text: string };

function show(value: unknown): string {
  return value === undefined ? "(none)" : JSON.stringify(value);
}

const CHECK_BY_FIELD: Record<string, CheckName> = {
  sha256: "local-hash",
  size: "local-hash",
  binarySha256: "binary",
  identity: "signature",
  immutable: "immutable",
};

// Field-by-field differences between a recorded pin and the one rebuilt from GitHub
export function diffPin(recorded: ToolPin, fresh: ToolPin): PinChange[] {
  const changes: PinChange[] = [];
  const field = (name: string, before: unknown, after: unknown) => {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const check = CHECK_BY_FIELD[name.split(".").at(-1) ?? ""] ?? "pin";
    changes.push({ field: name, check, text: `${name}: ${show(before)} → ${show(after)}` });
  };
  field("repo", recorded.repo, fresh.repo);
  field("version", recorded.version, fresh.version);
  field("publishedAt", recorded.publishedAt, fresh.publishedAt);
  field("immutable", recorded.immutable, fresh.immutable);
  field("identity", recorded.identity, fresh.identity);
  for (const platform of PLATFORM_NAMES) {
    const before = recorded.platforms[platform];
    const after = fresh.platforms[platform];
    if (before === undefined || after === undefined) {
      field(platform, before, after);
      continue;
    }
    field(`${platform}.asset`, before.asset, after.asset);
    field(`${platform}.size`, before.size, after.size);
    field(`${platform}.sha256`, before.sha256, after.sha256);
    field(`${platform}.archive`, before.archive, after.archive);
    field(`${platform}.entry`, before.entry, after.entry);
    field(`${platform}.binarySha256`, before.binarySha256, after.binarySha256);
  }
  return changes;
}
