export const MAX_KEY_CHARS = 8192;

export type ValueProblem = "empty" | "too_long" | "control_character" | "malformed";

export type ValueCheck = { ok: true; value: string } | { ok: false; problem: ValueProblem };

const CONTROL = /\p{Cc}/u;

// DESIGN.md §11.3: trimmed, 1 to 8,192 characters, no control characters
export function checkKeyValue(raw: string): ValueCheck {
  const value = raw.trim();
  if (value.length === 0) return { ok: false, problem: "empty" };
  if (value.length > MAX_KEY_CHARS) return { ok: false, problem: "too_long" };
  if (CONTROL.test(value)) return { ok: false, problem: "control_character" };
  // A lone surrogate isn't valid UTF-8 or UTF-16, so the stored key could differ from the typed one
  if (!value.isWellFormed()) return { ok: false, problem: "malformed" };
  return { ok: true, value };
}

export const VALUE_PROBLEM_TEXT: Readonly<Record<ValueProblem, string>> = Object.freeze({
  empty: "it's empty",
  too_long: `it's longer than ${MAX_KEY_CHARS.toLocaleString("en-GB")} characters`,
  control_character: "it contains control characters, such as a line break inside it",
  malformed: "it contains broken Unicode text",
});
