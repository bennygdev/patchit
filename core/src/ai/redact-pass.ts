import { maskLine } from "../scan/mask.ts";
import type { Redaction } from "../scanners/betterleaks/redact.ts";
import { type AiPayload, aiPayload } from "./payload.ts";

export type Redactor = (text: string) => Promise<Redaction>;

export type RedactedPayload =
  | { readonly ok: true; readonly payload: AiPayload; readonly redactedLines: number }
  | { readonly ok: false; readonly reason: "not_available" | "failed"; readonly message: string };

// Handles and enums are patchit's own; a redaction marker there would break the reply's refs
const NOT_TEXT = new Set(["ref", "kind"]);

function collect(value: unknown, key: string | null, out: string[]): void {
  if (typeof value === "string") {
    if (key === null || !NOT_TEXT.has(key)) out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collect(item, key, out);
  } else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) collect(v, k, out);
  }
}

function rebuild(value: unknown, key: string | null, next: () => string): unknown {
  if (typeof value === "string") return key !== null && NOT_TEXT.has(key) ? value : next();
  if (Array.isArray(value)) return value.map((item) => rebuild(item, key, next));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rebuild(v, k, next)]));
  }
  return value;
}

const failed = (message: string): RedactedPayload => ({ ok: false, reason: "failed", message });

// DESIGN.md §10.4: one last pass before anything is sent. Every text field goes through
// Betterleaks in one run, then file excerpts are masked. Any failure means nothing is sent
export async function redactPayload(
  payload: AiPayload,
  redact: Redactor,
): Promise<RedactedPayload> {
  const fields: string[] = [];
  collect(payload, null, fields);
  const counts = fields.map((f) => f.split("\n").length);
  const result = await redact(fields.join("\n"));
  if (!result.ok) return { ok: false, reason: result.reason, message: result.message };
  const lines = result.text.split("\n");
  if (lines.length !== counts.reduce((a, b) => a + b, 0)) {
    return failed("the secret check changed the payload's shape");
  }
  let at = 0;
  let index = 0;
  const rebuilt = rebuild(payload, null, () => {
    const count = counts[index++] ?? 0;
    const text = lines.slice(at, at + count).join("\n");
    at += count;
    return text;
  });
  const parsed = aiPayload.safeParse(rebuilt);
  if (!parsed.success) return failed("the secret check changed the payload's shape");
  const masked = parsed.data.excerpts?.map((e) => ({
    ...e,
    text: e.text.split("\n").map(maskLine).join("\n"),
  }));
  const out = masked === undefined ? parsed.data : { ...parsed.data, excerpts: masked };
  return { ok: true, payload: out, redactedLines: result.redactedLines };
}
