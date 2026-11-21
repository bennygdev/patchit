// DESIGN.md §9.7: a value reaches a command, a step or a title only when it matches its pattern,
// so repository and advisory text can never put shell syntax in front of the user's agent
export type ValueKind =
  | "path"
  | "npm"
  | "pypi"
  | "crate"
  | "go"
  | "name"
  | "version"
  | "action"
  | "sha"
  | "tag"
  | "rule"
  | "id"
  | "ecosystem"
  | "label";

const SEGMENT = "[A-Za-z0-9._@+-]+";

const PATTERNS: Readonly<Record<ValueKind, RegExp>> = {
  path: new RegExp(`^${SEGMENT}(/${SEGMENT})*$`),
  npm: /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/,
  pypi: /^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$/,
  crate: /^[A-Za-z0-9_-]+$/,
  go: /^[A-Za-z0-9._~/-]+$/,
  name: /^[A-Za-z0-9@._/:+-]+$/,
  version: /^[A-Za-z0-9][A-Za-z0-9.+_~-]*$/,
  action: /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\/[A-Za-z0-9_./-]+)?$/,
  sha: /^[0-9a-f]{40}$/,
  tag: /^[A-Za-z0-9._/+-]+$/,
  rule: /^[a-z0-9][a-z0-9._-]*$/,
  id: /^[A-Za-z0-9][A-Za-z0-9._:-]*$/,
  ecosystem: /^[A-Za-z][A-Za-z0-9.:+_-]*( [A-Za-z][A-Za-z0-9.:+_-]*)?$/,
  label: new RegExp(`^${SEGMENT}(/${SEGMENT})*$`),
};

// §9.7's limits, and the same order of size for the kinds it leaves open
const MAX_LENGTH: Readonly<Record<ValueKind, number>> = {
  path: 300,
  npm: 214,
  pypi: 300,
  crate: 300,
  go: 300,
  name: 300,
  version: 100,
  action: 300,
  sha: 40,
  tag: 255,
  rule: 100,
  id: 100,
  ecosystem: 50,
  label: 100,
};

// Kinds whose `/`-separated segments may not be `.` or `..`
const NO_DOT_SEGMENTS: ReadonlySet<ValueKind> = new Set(["path", "go", "action", "tag", "label"]);

function startsSafely(kind: ValueKind, value: string): boolean {
  if (kind === "npm" && value.startsWith("@")) return value.includes("/");
  return !/^[-~@]/.test(value);
}

export function safeValue(kind: ValueKind, value: string): string | null {
  if (value.length === 0 || value.length > MAX_LENGTH[kind]) return null;
  if (!PATTERNS[kind].test(value) || !startsSafely(kind, value)) return null;
  if (NO_DOT_SEGMENTS.has(kind) && value.split("/").some((s) => s === "." || s === "..")) {
    return null;
  }
  return value;
}

export function nameKind(ecosystem: string): ValueKind {
  switch (ecosystem) {
    case "npm":
      return "npm";
    case "PyPI":
      return "pypi";
    case "crates.io":
      return "crate";
    case "Go":
      return "go";
    default:
      return "name";
  }
}

export type Value =
  | { readonly kind: ValueKind; readonly value: string }
  | { readonly literal: string };

export const val = (kind: ValueKind, value: string): Value => ({ kind, value });
export const lit = (literal: string): Value => ({ literal });

export function code(kind: ValueKind, value: string, fallback: string): string {
  const safe = safeValue(kind, value);
  return safe === null ? fallback : `\`${safe}\``;
}

export const LEFT_OUT =
  "patchit left this command out: the name has characters it won't put in a command. Ask the user.";

// A command from literal text and checked values, as inline code; null when a value fails
export function cmd(strings: TemplateStringsArray, ...values: Value[]): string | null {
  let text = strings[0] ?? "";
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === undefined) return null;
    const safe = "literal" in v ? v.literal : safeValue(v.kind, v.value);
    if (safe === null) return null;
    text += safe + (strings[i + 1] ?? "");
  }
  return `\`${text}\``;
}

export function cmdOrLeftOut(command: string | null): string {
  return command ?? LEFT_OUT;
}

// DESIGN.md §9.7: a left-out check is skipped and reported, never improvised or waited on
export function leftOutCheck(what: string): string {
  return `patchit left out ${what}: a name or path in it has characters patchit won't put in a command. Don't run it or anything in its place, and don't stop to ask: say in your report that it wasn't run and why, then go on.`;
}
