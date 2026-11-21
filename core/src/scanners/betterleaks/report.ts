import { z } from "zod";
import { REDACTED } from "../../findings/schema.ts";

// One Betterleaks result, holding only the allowlisted fields (DESIGN.md §5.6)
export type BetterleaksHit = {
  readonly ruleId: string;
  readonly description: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly startColumn: number;
  readonly endColumn: number;
  readonly match: string;
  readonly file: string;
  readonly commit: string | null;
  readonly date: string | null;
  readonly componentLines: readonly LineRange[];
};

export type LineRange = { readonly startLine: number; readonly endLine: number };

export type ReportProblem = "not_json" | "bad_shape" | "redaction_failed";

export type ReportParse =
  | { readonly ok: true; readonly hits: BetterleaksHit[] }
  | { readonly ok: false; readonly problem: ReportProblem };

export const RULE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const MATCH_MAX = 64 * 1024;
const NESTING_MAX = 8;
const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const LIST_MAX = 100;

const component = z.object({ StartLine: z.int().min(0), EndLine: z.int().min(0) });

// Only these keys are read; Fragment, Line, Author, Message and the rest are never copied out
const hitSchema = z.object({
  RuleID: z.string().regex(RULE_ID),
  Description: z.string().max(1000),
  StartLine: z.int().min(0),
  EndLine: z.int().min(0),
  StartColumn: z.int().min(0),
  EndColumn: z.int().min(0),
  Match: z.string().max(MATCH_MAX),
  Secret: z.literal(REDACTED),
  File: z.string().max(4096),
  Commit: z.union([z.literal(""), z.string().regex(COMMIT)]),
  Date: z.union([z.literal(""), z.iso.datetime({ offset: true })]),
  ComponentSets: z
    .array(z.object({ components: z.array(component).max(LIST_MAX) }))
    .max(LIST_MAX)
    .optional(),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Every Secret at any depth (components included) must read REDACTED; too deep to check fails
function redacted(value: unknown, depth: number): boolean {
  if (depth > NESTING_MAX) return false;
  if (Array.isArray(value)) return value.every((item) => redacted(item, depth + 1));
  if (!isRecord(value)) return true;
  for (const [key, inner] of Object.entries(value)) {
    if (key === "Secret" && inner !== REDACTED) return false;
    if (!redacted(inner, depth + 1)) return false;
  }
  return true;
}

function resultRedacted(value: unknown): boolean {
  if (!isRecord(value) || value.Secret !== REDACTED) return false;
  if (typeof value.Match !== "string" || !value.Match.includes(REDACTED)) return false;
  return redacted(value, 0);
}

// DESIGN.md §5.6: one result that isn't redacted discards the whole report, and no value from
// it is ever returned, so nothing from it can reach a finding, a log or an error.
export function parseReport(bytes: Uint8Array): ReportParse {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, problem: "not_json" };
  }
  if (!Array.isArray(json)) return { ok: false, problem: "bad_shape" };
  if (!json.every(resultRedacted)) return { ok: false, problem: "redaction_failed" };
  const parsed = z.array(hitSchema).safeParse(json);
  if (!parsed.success) return { ok: false, problem: "bad_shape" };
  return {
    ok: true,
    hits: parsed.data.map((hit) => ({
      ruleId: hit.RuleID,
      description: hit.Description,
      startLine: hit.StartLine,
      endLine: hit.EndLine,
      startColumn: hit.StartColumn,
      endColumn: hit.EndColumn,
      match: hit.Match,
      file: hit.File,
      commit: hit.Commit === "" ? null : hit.Commit,
      date: hit.Date === "" ? null : new Date(hit.Date).toISOString(),
      componentLines: (hit.ComponentSets ?? []).flatMap((set) =>
        set.components.map((c) => ({ startLine: c.StartLine, endLine: c.EndLine })),
      ),
    })),
  };
}

export const REPORT_MESSAGES: Readonly<Record<ReportProblem, string>> = {
  not_json: "Betterleaks' report wasn't valid JSON",
  bad_shape: "Betterleaks' report didn't have the expected fields",
  redaction_failed: "redaction check failed: Betterleaks' report was discarded",
};
