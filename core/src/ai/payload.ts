import { z } from "zod";
import { kind } from "../api/common.ts";
import { capitalise, percent, percentile, score } from "../findings/format.ts";
import type { ThreatAvailability } from "../findings/tier.ts";
import type { Unit } from "../findings/units.ts";
import { ADVISORY_MAX_CHARS, advisoriesOf, clipChars } from "../prompts/advisories.ts";
import { cleanLine, cleanText } from "../prompts/clean.ts";
import { IDS_PER_FINDING } from "../prompts/findings-block.ts";
import type { PromptFinding, PromptScan, SecretLine } from "../prompts/inputs.ts";
import { own } from "../prompts/inputs.ts";
import { promptTitle } from "../prompts/title.ts";
import { safeValue } from "../prompts/values.ts";
import { type PayloadExcerpt, pickExcerpts } from "./excerpts.ts";
import { TRAINING_NOTE } from "./notices.ts";

export const FIXED_VERSIONS_PER_FINDING = 20;
const ZIZMOR_AUDITS = "https://docs.zizmor.sh/audits/#";

// What the payload builder needs: a subset of the fix prompt's input, so the server builds both
export type PayloadInput = {
  readonly unit: Pick<Unit, "unitId" | "key" | "kind">;
  readonly findings: readonly PromptFinding[];
  readonly secretLines: readonly SecretLine[];
  // Stored excerpts are keyed by finding fingerprint (DESIGN.md §8, §12.3)
  readonly scan: Pick<PromptScan, "advisories" | "excerpts">;
  readonly threatAvailable: ThreatAvailability;
};

const text = z.string();
const rule = z.strictObject({ id: text, description: text, docs: text.nullable().optional() });

const payloadFinding = z.strictObject({
  ref: text,
  kind,
  ids: z.array(text).optional(),
  title: text.optional(),
  severity: text.optional(),
  kev: z.boolean().nullable().optional(),
  epss: text.nullable().optional(),
  package: z
    .strictObject({ ecosystem: text, name: text, version: text, fixedVersions: z.array(text) })
    .nullable()
    .optional(),
  rule: rule.nullable().optional(),
  path: text.optional(),
  line: z.int().nullable().optional(),
});

// DESIGN.md §10.3. Training tiers leave out excerpts, paths and lines altogether (§10.5)
export const aiPayload = z.strictObject({
  unit: z.strictObject({ kind: z.enum(["package", "file"]), title: text }),
  findings: z.array(payloadFinding),
  advisories: z.array(z.strictObject({ id: text, summary: text, details: text })),
  excerpts: z
    .array(z.strictObject({ path: text, startLine: z.int(), endLine: z.int(), text }))
    .optional(),
  notes: z.array(text),
});
export type AiPayload = z.infer<typeof aiPayload>;
export type PayloadFinding = z.infer<typeof payloadFinding>;

export type BuiltPayload = {
  readonly payload: AiPayload;
  // Each ref sent, with the finding's fingerprint; the fingerprint itself is never sent
  readonly refs: ReadonlyMap<string, string>;
};

function severityText(f: PromptFinding["finding"]): string {
  const label = capitalise(f.severity.label);
  return f.severity.score === null ? label : `${label} (${score(f.severity.score)})`;
}

function ruleOf(f: PromptFinding["finding"]): z.infer<typeof rule> | null {
  if (f.secret !== null)
    return { id: cleanLine(f.secret.ruleId), description: cleanLine(f.secret.description) };
  if (f.workflow === null) return null;
  const id = safeValue("rule", f.workflow.ruleId);
  return {
    id: cleanLine(f.workflow.ruleId),
    description: cleanLine(f.title),
    docs: id === null ? null : `${ZIZMOR_AUDITS}${id}`,
  };
}

function packageOf(f: PromptFinding["finding"]): PayloadFinding["package"] {
  if (f.package === null) return null;
  return {
    ecosystem: cleanLine(f.package.ecosystem),
    name: cleanLine(f.package.name),
    version: cleanLine(f.package.version),
    fixedVersions: f.package.fixedVersions.slice(0, FIXED_VERSIONS_PER_FINDING).map(cleanLine),
  };
}

function findingOf(
  p: PromptFinding,
  ref: string,
  a: ThreatAvailability,
  training: boolean,
): PayloadFinding {
  const f = p.finding;
  // DESIGN.md §10.5: a secret or workflow finding sends its rule alone; never the file's text
  if (training && f.kind !== "package") return { ref, kind: f.kind, rule: ruleOf(f) };
  const shared = {
    ref,
    kind: f.kind,
    ids: f.ids.slice(0, IDS_PER_FINDING).map(cleanLine),
    title: cleanLine(f.title),
    severity: severityText(f),
    kev: a.kev ? p.threat.kev !== null : null,
    epss:
      p.threat.epss === null
        ? null
        : `${percent(p.threat.epss.probability)} (${percentile(p.threat.epss.percentile)})`,
    package: packageOf(f),
  };
  if (training) return shared;
  return { ...shared, rule: ruleOf(f), path: cleanLine(f.location.path), line: f.location.line };
}

// DESIGN.md §10.3 to §10.5: one unit's payload, before the last redaction pass and the size cap
export function buildPayload(input: PayloadInput, trainsOnInput: boolean): BuiltPayload {
  const refs = new Map<string, string>();
  const findings = input.findings.map((p, i) => {
    const ref = `f${i + 1}`;
    refs.set(ref, p.finding.fingerprint);
    return findingOf(p, ref, input.threatAvailable, trainsOnInput);
  });
  const advisories = advisoriesOf(input.findings, input.scan.advisories).map((a) => ({
    id: cleanLine(a.id),
    summary: clipChars(cleanText(a.summary).trim(), ADVISORY_MAX_CHARS),
    details: clipChars(cleanText(a.details).trim(), ADVISORY_MAX_CHARS),
  }));
  const title = promptTitle(
    input.unit,
    input.findings.map((p) => p.finding),
    { hidePath: trainsOnInput },
  );
  const unit = { kind: input.unit.kind, title };
  if (trainsOnInput) {
    return { payload: { unit, findings, advisories, notes: [TRAINING_NOTE] }, refs };
  }
  const notes: string[] = [];
  const excerpts: PayloadExcerpt[] = [];
  // DESIGN.md §10.3: package findings have no excerpts; lockfile lines add nothing
  if (input.unit.kind === "file") {
    const path = input.unit.key.slice("file:".length);
    const inFile = input.findings.filter((p) => p.finding.location.path === path);
    const stored = inFile.flatMap((p) => own(input.scan.excerpts, p.finding.fingerprint) ?? []);
    const picked = pickExcerpts(path, stored, inFile, input.secretLines);
    excerpts.push(...picked.excerpts);
    notes.push(...picked.notes);
  }
  return { payload: { unit, findings, advisories, excerpts, notes }, refs };
}
