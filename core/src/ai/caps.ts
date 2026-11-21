import { AI_PAYLOAD_MAX_CHARS } from "../api/ai.ts";
import type { AiPayload } from "./payload.ts";

// The payload as sent: indented, so the preview the user reviews is readable (DESIGN.md §10.6)
export function payloadText(payload: AiPayload): string {
  return JSON.stringify(payload, null, 2);
}

const fits = (p: AiPayload): boolean => payloadText(p).length <= AI_PAYLOAD_MAX_CHARS;

const NOTES = {
  excerpts: "Some file excerpt lines were left out to keep this under 32,000 characters.",
  details: "Some advisory details were left out to keep this under 32,000 characters.",
  advisories: "Some advisories were left out to keep this under 32,000 characters.",
} as const;

function withNote(p: AiPayload, note: string): AiPayload {
  return p.notes.includes(note) ? p : { ...p, notes: [...p.notes, note] };
}

function trimExcerpts(p: AiPayload): AiPayload {
  if (p.excerpts === undefined || p.excerpts.length === 0) return p;
  const current = withNote(p, NOTES.excerpts);
  const excerpts = [...p.excerpts];
  while (!fits({ ...current, excerpts }) && excerpts.length > 0) {
    const last = excerpts.pop();
    if (last === undefined) break;
    const lines = last.text.split("\n");
    if (lines.length > 1) {
      lines.pop();
      excerpts.push({ ...last, endLine: last.endLine - 1, text: lines.join("\n") });
    }
  }
  return { ...current, excerpts };
}

function dropDetails(p: AiPayload): AiPayload {
  const advisories = [...p.advisories];
  let current = withNote(p, NOTES.details);
  for (let i = advisories.length - 1; i >= 0 && !fits(current); i--) {
    const a = advisories[i];
    if (a !== undefined) advisories[i] = { ...a, details: "" };
    current = { ...current, advisories: [...advisories] };
  }
  return current;
}

function dropAdvisories(p: AiPayload): AiPayload {
  let current = withNote(p, NOTES.advisories);
  while (!fits(current) && current.advisories.length > 0) {
    current = { ...current, advisories: current.advisories.slice(0, -1) };
  }
  return current;
}

function dropFindings(p: AiPayload): AiPayload {
  let current = p;
  let dropped = 0;
  while (!fits(current) && current.findings.length > 1) {
    dropped++;
    const note = `${dropped} more finding${dropped === 1 ? " is" : "s are"} in this unit, not sent to keep this under 32,000 characters.`;
    current = { ...current, findings: p.findings.slice(0, -dropped), notes: [...p.notes, note] };
  }
  return current;
}

// DESIGN.md §10.3: excerpts go first, then advisory details, then advisories and findings
export function fitPayload(payload: AiPayload): AiPayload | null {
  if (fits(payload)) return payload;
  const steps = [trimExcerpts, dropDetails, dropAdvisories, dropFindings];
  let current = payload;
  for (const step of steps) {
    current = step(current);
    if (fits(current)) return current;
  }
  return null;
}
