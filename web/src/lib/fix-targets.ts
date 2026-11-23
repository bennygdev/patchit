import type { FindingView, UnitView } from "@patchit/core/api/findings";

// The version each package's unit upgrades to, for the tag's version step (DESIGN.md §9.5)
export function upgradeTargets(units: Pick<UnitView, "unitId" | "targets">[]): Map<string, string> {
  const to = new Map<string, string>();
  for (const unit of units) {
    for (const t of unit.targets) {
      if (t.kind === "upgrade" && t.to) to.set(`${unit.unitId}:${t.name}`, t.to);
    }
  }
  return to;
}

export function fixTargetOf(
  targets: Map<string, string>,
  f: Pick<FindingView, "unitId" | "package">,
): string | null {
  return f.package ? (targets.get(`${f.unitId}:${f.package.name}`) ?? null) : null;
}
