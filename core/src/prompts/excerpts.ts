import { attribute, cleanLines, escapeFences } from "./clean.ts";
import { own, type PromptFinding, type SecretLine, type StoredExcerpt } from "./inputs.ts";
import { code, safeValue } from "./values.ts";

// DESIGN.md §9.2 (defaults)
export const EXCERPT_CONTEXT_LINES = 20;
export const EXCERPT_MAX_LINES = 120;
export const EXCERPT_LINE_MAX_CHARS = 400;
const CUT_MARK = "…[cut]";

// DESIGN.md §9.8: files that commonly hold secrets are never excerpted, whatever was stored
const SECRET_FILES = [
  /^\.env$/,
  /^\.env\..+$/,
  /\.pem$/,
  /\.key$/,
  /\.p12$/,
  /\.pfx$/,
  /^id_rsa/,
  /^id_ed25519/,
  /^\.npmrc$/,
  /^\.pypirc$/,
  /^\.netrc$/,
  /^\.git-credentials$/,
];

export function isSecretFile(path: string): boolean {
  const lower = path.toLowerCase();
  const name = lower.split("/").pop() ?? lower;
  return SECRET_FILES.some((re) => re.test(name)) || /(^|\/)\.docker\/config\.json$/.test(lower);
}

// The reasons a scan stores instead of an excerpt; anything else reads as the last one
const EXCERPT_ERRORS: Readonly<Record<string, string>> = {
  redaction_failed: "redaction failed, so patchit stored no excerpt of it",
  unreadable: "patchit couldn't read it during the scan",
};
const UNKNOWN_ERROR = "patchit couldn't store a safe excerpt of it";

export type ExcerptPart = { blocks: string[]; note: string | null; cut: string[] };

const NONE: ExcerptPart = { blocks: [], note: null, cut: [] };

// DESIGN.md §12.3: excerpts are stored per finding; a file unit merges its findings' ranges
export function unitExcerpt(
  excerpts: Readonly<Record<string, StoredExcerpt>>,
  findings: readonly PromptFinding[],
): StoredExcerpt | undefined {
  const ranges: Extract<StoredExcerpt, { ranges: unknown }>["ranges"][number][] = [];
  let error: string | null = null;
  for (const { finding } of findings) {
    const stored = own(excerpts, finding.fingerprint);
    if (stored === undefined) continue;
    if ("ranges" in stored) ranges.push(...stored.ranges);
    else if (error === null || stored.error === "redaction_failed") error = stored.error;
  }
  if (ranges.length > 0) return { ranges };
  return error === null ? undefined : { error };
}

function storedLines(stored: Extract<StoredExcerpt, { ranges: unknown }>): Map<number, string> {
  const lines = new Map<number, string>();
  for (const r of stored.ranges) {
    const texts = cleanLines(r.text.split("\n"));
    texts.forEach((text, i) => {
      const n = r.startLine + i;
      if (n <= r.endLine && !lines.has(n)) lines.set(n, text);
    });
  }
  return lines;
}

// DESIGN.md §9.8 and §10.4 step 3, again at prompt time: every secret's own lines replaced whole
function redact(lines: Map<number, string>, path: string, secrets: readonly SecretLine[]): void {
  for (const s of secrets) {
    if (s.path !== path || s.line === null) continue;
    const start = s.line;
    const end = Math.max(start, s.endLine ?? start);
    const marker = `[REDACTED:${safeValue("rule", s.ruleId) ?? "secret"}]`;
    for (const n of lines.keys()) if (n >= start && n <= end) lines.set(n, marker);
  }
}

// Each finding's own lines first, then outwards, until the prompt's line cap
function pickLines(available: ReadonlySet<number>, findings: readonly PromptFinding[]): number[] {
  const picked = new Set<number>();
  const add = (n: number): void => {
    if (available.has(n) && picked.size < EXCERPT_MAX_LINES) picked.add(n);
  };
  const sorted = [...available].sort((a, b) => a - b);
  for (const { finding: f } of findings) {
    if (f.location.line === null) continue;
    const start = f.location.line;
    const end = Math.max(start, f.location.endLine ?? start);
    for (const n of sorted) if (n >= start && n <= end) add(n);
    for (let d = 1; d <= EXCERPT_CONTEXT_LINES; d++) {
      add(end + d);
      add(start - d);
    }
  }
  return [...picked].sort((a, b) => a - b);
}

function runs(numbers: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const n of numbers) {
    const last = out.at(-1);
    if (last !== undefined && last[1] === n - 1) last[1] = n;
    else out.push([n, n]);
  }
  return out;
}

function clipLine(text: string): string {
  const chars = [...text];
  if (chars.length <= EXCERPT_LINE_MAX_CHARS) return text;
  return `${chars.slice(0, EXCERPT_LINE_MAX_CHARS - CUT_MARK.length).join("")}${CUT_MARK}`;
}

function wanted(available: ReadonlySet<number>, findings: readonly PromptFinding[]): number {
  const all = new Set<number>();
  for (const { finding: f } of findings) {
    if (f.location.line === null) continue;
    const from = f.location.line - EXCERPT_CONTEXT_LINES;
    const to = Math.max(f.location.line, f.location.endLine ?? 0) + EXCERPT_CONTEXT_LINES;
    for (const n of available) if (n >= from && n <= to) all.add(n);
  }
  return all.size;
}

// DESIGN.md §9.2: ±20 lines around each finding, merged, at most 120 lines, long lines cut
export function excerptPart(
  path: string,
  stored: StoredExcerpt | undefined,
  findings: readonly PromptFinding[],
  secrets: readonly SecretLine[],
): ExcerptPart {
  const file = code("path", path, "this file");
  if (isSecretFile(path)) {
    return {
      ...NONE,
      note: `patchit never shows excerpts of files that commonly hold secrets, such as ${file}.`,
    };
  }
  if (stored === undefined) return NONE;
  if ("error" in stored) {
    return {
      ...NONE,
      note: `No excerpt of ${file}: ${EXCERPT_ERRORS[stored.error] ?? UNKNOWN_ERROR}.`,
    };
  }
  const lines = storedLines(stored);
  redact(lines, path, secrets);
  const available = new Set(lines.keys());
  const picked = pickLines(available, findings);
  // Escaped as one text, so a bracket at the end of one line and a name on the next still count
  const blocks = runs(picked).map(([a, b]) => {
    const text = [];
    for (let n = a; n <= b; n++) text.push(clipLine(lines.get(n) ?? ""));
    return `<untrusted-file path="${attribute(path)}" lines="${a}-${b}">\n${escapeFences(text.join("\n"))}\n</untrusted-file>`;
  });
  const cut: string[] = [];
  let note: string | null = null;
  if (wanted(available, findings) > picked.length) {
    cut.push(`excerpt lines past ${EXCERPT_MAX_LINES}`);
    note = `patchit shows at most ${EXCERPT_MAX_LINES} lines of excerpts. Read ${file} for the rest.`;
  }
  if (picked.some((n) => [...(lines.get(n) ?? "")].length > EXCERPT_LINE_MAX_CHARS)) {
    cut.push(`excerpt lines past ${EXCERPT_LINE_MAX_CHARS} characters`);
  }
  return { blocks, note, cut };
}
