import type { Explanation } from "../api/ai.ts";
import { attribute, blockText } from "./clean.ts";
import type { PromptFinding } from "./inputs.ts";

// DESIGN.md §10.10: the AI's text reaches a prompt only here, as data. Only a current
// explanation is used; a stale one was made from other inputs
export function analysisBlock(
  explanation: Explanation | null,
  listed: readonly PromptFinding[],
): string | null {
  if (explanation === null || explanation.state !== "current" || explanation.output === null) {
    return null;
  }
  const out = explanation.output;
  const numbers = new Map(listed.map((p, i) => [p.finding.fingerprint, i + 1]));
  const lines = [`Summary: ${blockText(out.summary)}`];
  const perFinding = out.findings
    .flatMap((f) => {
      const n = numbers.get(f.fingerprint);
      return n === undefined ? [] : [{ n, f }];
    })
    .sort((a, b) => a.n - b.n);
  for (const { n, f } of perFinding) {
    lines.push(`Finding ${n}: ${blockText(f.risk)} Exploitability: ${f.exploitability}.`);
    if (f.likelyFalsePositive)
      lines.push(`Finding ${n} may be a false positive: ${blockText(f.reason)}`);
    else if (f.reason.trim() !== "") lines.push(`Finding ${n}, reason: ${blockText(f.reason)}`);
  }
  if (out.fixNotes.trim() !== "") lines.push(`Fix notes: ${blockText(out.fixNotes)}`);
  lines.push(`Confidence: ${out.confidence}.`);
  const attrs = [
    `provider="${attribute(explanation.provider)}"`,
    `model="${attribute(explanation.model)}"`,
    `created="${attribute(explanation.createdAt)}"`,
  ].join(" ");
  return `<untrusted-analysis ${attrs}>\n${lines.join("\n")}\n</untrusted-analysis>`;
}
