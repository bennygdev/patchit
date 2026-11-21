import type { Target } from "../api/findings.ts";
import { PROMPT_MAX_CHARS, type PromptResponse } from "../api/prompts.ts";
import { type AdvisoryDetail, advisoriesOf, advisoryPart } from "./advisories.ts";
import { analysisBlock } from "./analysis.ts";
import { checksBlock } from "./checks.ts";
import { excerptPart, unitExcerpt } from "./excerpts.ts";
import { findingsBlock } from "./findings-block.ts";
import { own, type PromptFinding, type PromptInput } from "./inputs.ts";
import { REPORT_BLOCK, RULES_BLOCK } from "./rules.ts";
import { packageSteps } from "./steps/package.ts";
import { secretSteps } from "./steps/secret.ts";
import { workflowSteps } from "./steps/workflow.ts";
import { targetBlock } from "./target-block.ts";
import { isMaliciousUnit, promptTitle, unitPath } from "./title.ts";
import { code, safeValue } from "./values.ts";

type Level = { excerpts: boolean; advisories: AdvisoryDetail; analysis: boolean; limit: number };

const byRank = (a: PromptFinding, b: PromptFinding): number =>
  (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
  (a.finding.fingerprint < b.finding.fingerprint ? -1 : 1);

function scopeLine(input: PromptInput, cut: readonly string[]): string {
  const version = safeValue("version", input.patchitVersion);
  const who = version === null ? "patchit" : `patchit ${version}`;
  const repo = code("label", input.scan.source.label, "this repository");
  const date = /^\d{4}-\d{2}-\d{2}/.exec(input.scan.startedAt)?.[0];
  const when = date === undefined ? "" : ` on ${date}`;
  const cutText = cut.length === 0 ? "" : ` Cut to fit: ${cut.join("; ")}.`;
  return `From ${who}'s scan of ${repo}${when}.${cutText}`;
}

function stepsFor(
  input: PromptInput,
  listed: readonly PromptFinding[],
  targets: readonly Target[],
) {
  if (input.unit.kind === "package") {
    const upgrade = targets.find((t) => t.kind === "upgrade");
    return packageSteps(
      listed,
      upgrade?.kind === "upgrade" ? upgrade : undefined,
      isMaliciousUnit(listed.map((p) => p.finding)),
    );
  }
  const numbered = listed.map((p, i) => ({ n: i + 1, f: p.finding }));
  const secrets = numbered.flatMap(({ n, f }) =>
    f.secret === null
      ? []
      : [
          {
            n,
            ruleId: f.secret.ruleId,
            line: f.location.line,
            tracked: f.secret.tracked,
            commits: f.secret.commits.length,
          },
        ],
  );
  const workflows = numbered.flatMap(({ n, f }) =>
    f.workflow === null ? [] : [{ n, ruleId: f.workflow.ruleId }],
  );
  return [...secretSteps(unitPath(input.unit.key), secrets), ...workflowSteps(workflows, targets)];
}

const stepsBlock = (items: readonly string[]): string =>
  `<steps>\n${items.map((s, i) => `${i + 1}. ${s}`).join("\n")}\n</steps>`;

// One rendering at a given level of cutting; the cut list says what this level left out
function render(input: PromptInput, all: readonly PromptFinding[], level: Level) {
  const listed = all.slice(0, level.limit);
  const targets = own(input.scan.targets, input.unit.key) ?? [];
  const path = unitPath(input.unit.key);
  const cut: string[] = [];
  const parts: string[] = [];
  const advisories = advisoriesOf(listed, input.scan.advisories);
  const adv = advisoryPart(advisories, level.advisories);
  if (level.advisories !== "full" && adv.hasDetails) cut.push("advisory details");
  if (level.advisories === "none" && advisories.length > 0) cut.push("advisory summaries");
  cut.push(...adv.cut);
  const excerpt =
    input.unit.kind === "file"
      ? excerptPart(path, unitExcerpt(input.scan.excerpts, all), listed, input.secretLines)
      : { blocks: [], note: null, cut: [] };
  if (!level.excerpts && excerpt.blocks.length > 0) cut.push("excerpts");
  else cut.push(...excerpt.cut);
  const analysis = analysisBlock(input.explanation, listed);
  if (!level.analysis && analysis !== null) cut.push("the AI analysis");
  if (listed.length < all.length) cut.push(`findings past the first ${listed.length}`);
  const title = promptTitle(
    input.unit,
    all.map((p) => p.finding),
  );
  parts.push(`# patchit fix: ${title}`, scopeLine(input, cut), RULES_BLOCK);
  parts.push(findingsBlock(input.unit.key, listed, all.length, input.threatAvailable));
  const target = targetBlock(targets, { kind: input.unit.kind, findings: listed });
  if (target !== null) parts.push(target);
  parts.push(...adv.blocks);
  if (adv.more !== null) parts.push(adv.more);
  if (level.excerpts) parts.push(...excerpt.blocks);
  if (excerpt.note !== null && (level.excerpts || excerpt.blocks.length === 0))
    parts.push(excerpt.note);
  if (level.analysis && analysis !== null) parts.push(analysis);
  parts.push(stepsBlock(stepsFor(input, listed, targets)));
  parts.push(checksBlock(input.unit.kind, path, listed, input.scan), REPORT_BLOCK);
  return { markdown: `${parts.join("\n\n")}\n`, cut };
}

const fits = (markdown: string): boolean => markdown.length <= PROMPT_MAX_CHARS;

// DESIGN.md §9.2: past 60,000 characters excerpts go first, then advisory details, then the
// rest of the advisories and the AI analysis, then findings from the end of the list
export function buildUnitPrompt(input: PromptInput): PromptResponse {
  const all = [...input.findings].sort(byRank);
  if (all.length === 0) throw new Error("a unit always has at least one open finding");
  const n = all.length;
  const levels: Level[] = [
    { excerpts: true, advisories: "full", analysis: true, limit: n },
    { excerpts: false, advisories: "full", analysis: true, limit: n },
    { excerpts: false, advisories: "summary", analysis: true, limit: n },
    { excerpts: false, advisories: "none", analysis: true, limit: n },
    { excerpts: false, advisories: "none", analysis: false, limit: n },
  ];
  let result = render(input, all, levels[0] as Level);
  for (const level of levels.slice(1)) {
    if (fits(result.markdown)) break;
    result = render(input, all, level);
  }
  if (!fits(result.markdown)) {
    const last = levels[levels.length - 1] as Level;
    let low = 1;
    let high = n - 1;
    let best = render(input, all, { ...last, limit: 1 });
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const tried = render(input, all, { ...last, limit: mid });
      if (fits(tried.markdown)) {
        best = tried;
        low = mid + 1;
      } else high = mid - 1;
    }
    result = best;
  }
  if (!fits(result.markdown)) throw new Error("a one-finding prompt is over the cap");
  return { unitId: input.unit.unitId, markdown: result.markdown, findingCount: n, cut: result.cut };
}
