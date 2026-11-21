import type { StoredFinding } from "../findings/schema.ts";
import { type OsvTargetAdvisory, osvTargetAdvisory } from "../prompts/ranges.ts";
import { computeTargets, type TargetDeps, type TargetsResult } from "../prompts/targets.ts";
import type { AdvisoryRanges } from "../scanners/osv/versions.ts";
import { readFileLines } from "./read-lines.ts";

const USES_LINES = 5;
const MAX_AFFECTED = 1000;

// OSV-Scanner's ranges per finding, rebuilt as the OSV records computeTargets reads (§9.5)
export function targetAdvisories(
  findings: readonly StoredFinding[],
  ranges: Readonly<Record<string, readonly AdvisoryRanges[]>>,
): Map<string, OsvTargetAdvisory> {
  const affected = new Map<string, NonNullable<OsvTargetAdvisory["affected"]>>();
  for (const f of findings) {
    if (f.kind !== "package" || !Object.hasOwn(ranges, f.fingerprint)) continue;
    const pkg = { ecosystem: f.package.ecosystem, name: f.package.name };
    for (const advisory of ranges[f.fingerprint] ?? []) {
      const list = affected.get(advisory.id) ?? [];
      const seen = list.some(
        (a) => a.package?.ecosystem === pkg.ecosystem && a.package.name === pkg.name,
      );
      if (seen || list.length >= MAX_AFFECTED) continue;
      list.push({
        package: pkg,
        ranges: advisory.ranges.map((r) => ({
          type: r.type,
          events: r.events.map((e) => ({
            ...(e.introduced === undefined ? {} : { introduced: e.introduced }),
            ...(e.fixed === undefined ? {} : { fixed: e.fixed }),
            ...(e.lastAffected === undefined ? {} : { last_affected: e.lastAffected }),
            ...(e.limit === undefined ? {} : { limit: e.limit }),
          })),
        })),
      });
      affected.set(advisory.id, list);
    }
  }
  const out = new Map<string, OsvTargetAdvisory>();
  for (const [id, list] of affected) {
    const parsed = osvTargetAdvisory.safeParse({ id, affected: list });
    if (parsed.success) out.set(id, parsed.data);
  }
  return out;
}

// DESIGN.md §8 step 7: every unit's targets from its observed findings, while the root exists
export async function scanTargets(
  observed: readonly StoredFinding[],
  advisories: ReadonlyMap<string, OsvTargetAdvisory>,
  scanRoot: string,
  deps: Omit<TargetDeps, "readLine">,
): Promise<TargetsResult> {
  const wanted = new Map<string, Set<number>>();
  for (const f of observed) {
    if (f.kind !== "workflow" || f.workflow.ruleId !== "unpinned-uses") continue;
    const start = f.location.line;
    if (start === null) continue;
    const lines = wanted.get(f.location.path) ?? new Set<number>();
    for (let n = start; n < start + USES_LINES; n++) lines.add(n);
    wanted.set(f.location.path, lines);
  }
  const texts = new Map<string, Map<number, string>>();
  for (const [path, lines] of wanted) {
    texts.set(path, await readFileLines(scanRoot, path, lines));
  }
  return computeTargets(observed, advisories, {
    ...deps,
    readLine: (path, line) => texts.get(path)?.get(line) ?? null,
  });
}
