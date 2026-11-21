import { z } from "zod";
import {
  AI_FIX_NOTES_MAX,
  AI_REASON_MAX,
  AI_RISK_MAX,
  AI_SUMMARY_MAX,
  confidence,
  type ExplanationOutput,
  explanationOutput,
  exploitability,
} from "../api/ai.ts";
import { cleanText } from "../prompts/clean.ts";

export const MAX_REPLY_FINDINGS = 1000;
const REF_MAX = 20;

// DESIGN.md §10.8. What a provider is sent leaves out length limits, which not every
// structured-output mode accepts; the system prompt states them and zod enforces them
export const OUTPUT_JSON_SCHEMA = Object.freeze({
  type: "object",
  properties: {
    summary: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          ref: { type: "string" },
          risk: { type: "string" },
          exploitability: { type: "string", enum: exploitability.options },
          likelyFalsePositive: { type: "boolean" },
          reason: { type: "string" },
        },
        required: ["ref", "risk", "exploitability", "likelyFalsePositive", "reason"],
        additionalProperties: false,
      },
    },
    fixNotes: { type: "string" },
    confidence: { type: "string", enum: confidence.options },
  },
  required: ["summary", "findings", "fixNotes", "confidence"],
  additionalProperties: false,
});

export const OUTPUT_SCHEMA_NAME = "patchit_explanation";

const replyFinding = z.object({
  ref: z.string().max(REF_MAX),
  risk: z.string().max(AI_RISK_MAX),
  exploitability,
  likelyFalsePositive: z.boolean(),
  reason: z.string().max(AI_REASON_MAX),
});

const reply = z.object({
  summary: z.string().max(AI_SUMMARY_MAX),
  findings: z.array(replyFinding).max(MAX_REPLY_FINDINGS),
  fixNotes: z.string().max(AI_FIX_NOTES_MAX),
  confidence,
});

export type ParsedReply =
  | { readonly ok: true; readonly output: ExplanationOutput; readonly dropped: number }
  | { readonly ok: false; readonly problem: "not_json" | "schema" };

const FENCE = /^```(?:json)?\s*\n([\s\S]*)\n```$/;

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = text.trim();
  const body = FENCE.exec(trimmed)?.[1] ?? trimmed;
  try {
    return { ok: true, value: JSON.parse(body) };
  } catch {
    return { ok: false };
  }
}

// DESIGN.md §10.8: over-long strings make the reply invalid; a ref that wasn't sent is dropped,
// and each finding is explained once. `refs` maps each sent ref to its fingerprint
export function parseReply(text: string, refs: ReadonlyMap<string, string>): ParsedReply {
  const json = parseJson(text);
  if (!json.ok) return { ok: false, problem: "not_json" };
  const parsed = reply.safeParse(json.value);
  if (!parsed.success) return { ok: false, problem: "schema" };
  const seen = new Set<string>();
  const findings: ExplanationOutput["findings"] = [];
  for (const entry of parsed.data.findings) {
    const fingerprint = refs.get(entry.ref);
    if (fingerprint === undefined || seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    findings.push({
      fingerprint,
      risk: cleanText(entry.risk),
      exploitability: entry.exploitability,
      likelyFalsePositive: entry.likelyFalsePositive,
      reason: cleanText(entry.reason),
    });
  }
  const output = explanationOutput.safeParse({
    summary: cleanText(parsed.data.summary),
    fixNotes: cleanText(parsed.data.fixNotes),
    confidence: parsed.data.confidence,
    findings,
  });
  if (!output.success) return { ok: false, problem: "schema" };
  return { ok: true, output: output.data, dropped: parsed.data.findings.length - findings.length };
}
