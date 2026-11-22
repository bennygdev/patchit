import type { Target } from "../../api/findings.ts";
import { blockLine } from "../clean.ts";
import { cmd, cmdOrLeftOut, code, val } from "../values.ts";
import { ruleDocsUrl, ruleFix, ZIZMOR_AUDITS } from "./workflow-rules.ts";

export type Numbered = { n: number; ruleId: string };

const INDENT = "   ";

export function refs(numbers: readonly number[]): string {
  return numbers.length === 1 ? `finding ${numbers[0]}` : `findings ${numbers.join(", ")}`;
}

function pinItem(t: Extract<Target, { kind: "pin" }>): string {
  const action = code("action", t.action, "");
  const tag = code("tag", t.ref, "");
  if (action === "" || tag === "")
    return "An action patchit won't print: pin it to a full commit SHA by hand.";
  const uses = `\`${t.action}@${t.ref}\``;
  if (t.sha !== null && code("sha", t.sha, "") !== "") {
    return `${uses}: change it to \`uses: ${t.action}@${t.sha} # ${t.ref}\``;
  }
  const [owner = "", repo = ""] = t.action.split("/");
  const lookup = cmdOrLeftOut(
    cmd`git ls-remote https://github.com/${val("action", `${owner}/${repo}`)} refs/tags/${val("tag", t.ref)}`,
  );
  return `${uses}: patchit couldn't look up its commit. Run ${lookup} and use the commit SHA it prints (from the line ending in \`^{}\`, if there is one), with the tag as a comment.`;
}

function unpinnedStep(targets: readonly Target[]): string {
  const items = targets.flatMap((t) => {
    if (t.kind === "pin") return [pinItem(t)];
    if (t.kind === "manual") return [blockLine(t.note)];
    return [];
  });
  if (items.length === 0)
    return "pin each `uses:` zizmor flagged to a full commit SHA, with the tag as a comment.";
  return `pin each action to its commit SHA, with the tag as a comment:\n${items.map((i) => `${INDENT}- ${i}`).join("\n")}`;
}

// One step per zizmor rule, in the order the findings rank
export function workflowSteps(findings: readonly Numbered[], targets: readonly Target[]): string[] {
  const byRule = new Map<string, number[]>();
  for (const f of findings) byRule.set(f.ruleId, [...(byRule.get(f.ruleId) ?? []), f.n]);
  return [...byRule].map(([ruleId, numbers]) => {
    const rule = code("rule", ruleId, "");
    const where = refs(numbers);
    if (rule === "") return `Fix ${where} as zizmor's documentation describes: ${ZIZMOR_AUDITS}`;
    if (ruleId === "unpinned-uses") return `${rule} (${where}): ${unpinnedStep(targets)}`;
    const fix = ruleFix(ruleId);
    if (fix !== null) return `${rule} (${where}): ${fix}`;
    return `Fix ${rule} (${where}) as zizmor's documentation describes: ${ruleDocsUrl(ruleId)}`;
  });
}
