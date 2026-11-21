import type { RepoSummary } from "../api/repos.ts";
import type { Result } from "../findings/result.ts";
import { toFindingView } from "../findings/view.ts";
import type { ExportInput } from "./input.ts";
import {
  type ExportRepo,
  type ExportUnit,
  type FindingsExport,
  findingsExport,
  JSON_EXPORT_SCHEMA,
} from "./json-shape.ts";

function repoOf(repo: RepoSummary): ExportRepo {
  const gh = repo.github;
  return {
    id: repo.id,
    kind: repo.kind,
    label: repo.label,
    github:
      gh === null
        ? null
        : { owner: gh.owner, name: gh.name, defaultBranch: gh.defaultBranch, ref: gh.ref },
  };
}

function unitsOf(input: ExportInput): ExportUnit[] {
  return input.read.units.map((u) => {
    const ai = input.explanations.get(u.unitId) ?? null;
    return {
      unitId: u.unitId,
      key: u.key,
      kind: u.kind,
      title: u.title,
      rank: u.rank,
      fingerprints: [...u.fingerprints],
      ai: ai === null ? null : { ...ai, untrusted: true },
    };
  });
}

// DESIGN.md §15.1: every finding in every tab, as the API views it, checked before it's written
export function buildJsonExport(input: ExportInput): Result<FindingsExport> {
  const { lanes, data } = input.scan;
  const draft = {
    schema: JSON_EXPORT_SCHEMA,
    generatedAt: input.generatedAt.toISOString(),
    patchitVersion: input.patchitVersion,
    repo: repoOf(input.repo),
    scan: {
      id: input.scan.id,
      repoId: input.scan.repoId,
      status: input.scan.status,
      trigger: input.scan.trigger,
      startedAt: input.scan.startedAt,
      finishedAt: input.scan.finishedAt,
      source: input.scan.source,
      counts: input.scan.counts,
      error: input.scan.error,
      lanes,
    },
    data: { ...data, threatAvailable: input.read.threatAvailable },
    findings: input.read.findings.map(toFindingView),
    units: unitsOf(input),
  };
  const parsed = findingsExport.safeParse(draft);
  if (!parsed.success) {
    const where = parsed.error.issues[0]?.path.join(".") ?? "";
    return { ok: false, error: `The JSON export didn't match its schema at "${where}".` };
  }
  return { ok: true, value: parsed.data };
}
