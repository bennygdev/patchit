import type { LaneStatus } from "../api/scans.ts";
import type { EvaluatedFinding } from "../findings/evaluate.ts";
import type { ExportInput } from "./input.ts";
import { resultOf, SRCROOT } from "./sarif-results.ts";
import { PATCHIT_URI, ruleIdOf, ruleOf, SCANNER_URIS } from "./sarif-rules.ts";
import type { SarifNotification, SarifRule, SarifRun, SarifTrimmed } from "./sarif-types.ts";

const SCANNER_ORDER = ["osv-scanner", "betterleaks", "zizmor"];

export type RunGroup = {
  scanner: string;
  version: string;
  lanes: LaneStatus[];
  // Best-ranked first, as readFindings orders them
  members: EvaluatedFinding[];
};

const ran = (l: LaneStatus): boolean => l.state === "done" || l.state === "failed";

// DESIGN.md §15.2: one run per scanner that ran or has findings; Fixed-tab findings are left out
export function groupRuns(input: ExportInput): RunGroup[] {
  const groups = new Map<string, RunGroup>();
  const groupOf = (scanner: string, version: string): RunGroup => {
    const found = groups.get(scanner);
    if (found !== undefined) return found;
    const lanes = input.scan.lanes.filter((l) => l.scanner === scanner);
    const group: RunGroup = { scanner, version: lanes[0]?.version ?? version, lanes, members: [] };
    groups.set(scanner, group);
    return group;
  };
  for (const lane of input.scan.lanes) if (ran(lane)) groupOf(lane.scanner, lane.version);
  for (const e of input.read.findings) {
    if (e.tab === "fixed") continue;
    groupOf(e.finding.scanner.name, e.finding.scanner.version).members.push(e);
  }
  const position = (name: string): number => {
    const i = SCANNER_ORDER.indexOf(name);
    return i === -1 ? SCANNER_ORDER.length : i;
  };
  return [...groups.values()].sort((a, b) => position(a.scanner) - position(b.scanner));
}

function laneNotes(lanes: readonly LaneStatus[]): SarifNotification[] {
  return lanes.flatMap((l): SarifNotification[] => {
    if (l.state === "failed") {
      const text = `The ${l.lane} pass didn't finish, so its earlier findings were carried forward.`;
      return [{ level: "error", message: { text } }];
    }
    if (l.state === "done" && l.partial) {
      return [{ level: "warning", message: { text: `The ${l.lane} pass finished only in part.` } }];
    }
    return [];
  });
}

export type RunExtras = { notes: SarifNotification[]; trimmed: SarifTrimmed | null };

export function buildRun(
  group: RunGroup,
  kept: readonly EvaluatedFinding[],
  input: ExportInput,
  extras: RunExtras,
): SarifRun {
  const byRule = new Map<string, EvaluatedFinding[]>();
  for (const e of kept) {
    const id = ruleIdOf(e.finding);
    byRule.set(id, [...(byRule.get(id) ?? []), e]);
  }
  const rules: SarifRule[] = [];
  const index = new Map<string, number>();
  for (const [id, members] of byRule) {
    const rule = ruleOf(members.map((m) => m.finding));
    if (rule === null) continue;
    index.set(id, rules.length);
    rules.push(rule);
  }
  const ranLanes = group.lanes.filter(ran);
  const gh = input.repo.github;
  const { commit, ref } = input.scan.source;
  return {
    tool: {
      driver: {
        name: group.scanner,
        version: group.version,
        informationUri: SCANNER_URIS[group.scanner] ?? PATCHIT_URI,
        rules,
      },
    },
    conversion: {
      tool: {
        driver: { name: "patchit", version: input.patchitVersion, informationUri: PATCHIT_URI },
      },
    },
    invocations: [
      {
        executionSuccessful: ranLanes.length > 0 && ranLanes.every((l) => l.state === "done"),
        toolExecutionNotifications: [...laneNotes(group.lanes), ...extras.notes],
      },
    ],
    automationDetails: { id: `patchit/${group.scanner}/${input.scan.id}` },
    ...(gh === null
      ? {}
      : {
          versionControlProvenance: [
            {
              repositoryUri: `https://github.com/${gh.owner}/${gh.name}`,
              ...(commit === null ? {} : { revisionId: commit }),
              ...(ref === null ? {} : { branch: ref }),
            },
          ],
        }),
    originalUriBaseIds: { [SRCROOT]: { description: { text: "The repository's root folder" } } },
    results: kept.map((e) => resultOf(e, index.get(ruleIdOf(e.finding)) ?? 0)),
    properties: {
      patchit: { scanId: input.scan.id, results: kept.length, trimmed: extras.trimmed },
    },
  };
}
