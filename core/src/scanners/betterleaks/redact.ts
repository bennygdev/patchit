import { RUN_LIMITS } from "../run/limits.ts";
import { runScanner, type ScannerRun } from "../run/scanner.ts";
import { betterleaksArgs } from "./args.ts";
import { betterleaksConfig, writeConfig } from "./config.ts";
import { type BetterleaksRequest, installedBinary, readRun } from "./outcome.ts";
import { RULE_ID } from "./report.ts";

export const REDACT_INPUT_MAX = 1024 * 1024;

export type LineMark = {
  readonly startLine: number;
  readonly endLine: number;
  readonly ruleId: string;
};

export type Redaction =
  | { readonly ok: true; readonly text: string; readonly redactedLines: number }
  | { readonly ok: false; readonly reason: "not_available" | "failed"; readonly message: string };

// DESIGN.md §10.4: flagged lines are replaced whole; a mark outside the text returns nothing
export function redactLines(text: string, marks: readonly LineMark[]): string | null {
  const lines = text.split("\n");
  const rules = new Map<number, string[]>();
  for (const mark of marks) {
    const { startLine, endLine, ruleId } = mark;
    if (!RULE_ID.test(ruleId) || !Number.isSafeInteger(startLine) || startLine < 1) return null;
    const end = Math.max(startLine, endLine);
    if (!Number.isSafeInteger(end) || end > lines.length) return null;
    for (let n = startLine; n <= end; n++) {
      const list = rules.get(n) ?? [];
      if (!list.includes(ruleId)) list.push(ruleId);
      rules.set(n, list);
    }
  }
  return lines
    .map((line, i) => {
      const list = rules.get(i + 1);
      return list === undefined ? line : list.map((rule) => `[REDACTED:${rule}]`).join(" ");
    })
    .join("\n");
}

const failed = (message: string): Redaction => ({ ok: false, reason: "failed", message });

// DESIGN.md §10.4 step 2. The payload and what Betterleaks found in it stay out of every message.
export async function redactWithBetterleaks(
  text: string,
  req: BetterleaksRequest,
): Promise<Redaction> {
  const input = new TextEncoder().encode(text);
  if (input.length > REDACT_INPUT_MAX) return failed("the text is too large to check for secrets");
  const installed = await installedBinary(req);
  if (!installed.ok) {
    const lane = installed.lane;
    if (lane.state === "not_checked")
      return { ok: false, reason: "not_available", message: lane.reason };
    return failed(lane.state === "failed" ? lane.message : "Betterleaks isn't ready");
  }
  const config = betterleaksConfig({ kind: "plain" }, req.hostPlatform ?? process.platform);
  let run: ScannerRun;
  try {
    run = await (req.run ?? runScanner)(
      {
        binary: installed.binary,
        tool: { tool: "betterleaks", mode: "stdin", input },
        args: (dirs) => betterleaksArgs({ kind: "stdin" }, writeConfig(dirs, config), dirs),
        limits: RUN_LIMITS["betterleaks-stdin"],
        ...(req.signal === undefined ? {} : { signal: req.signal }),
      },
      req.runner,
    );
  } catch {
    return failed("couldn't write Betterleaks' config for the run");
  }
  const read = readRun(run);
  if (!read.ok) {
    const lane = read.lane;
    return failed(lane.state === "failed" ? lane.message : "the secret check was cancelled");
  }
  // A partial run may have missed a secret, so its text is never passed on
  if (read.partial !== null) return failed(read.partial.message);
  // A composite rule's parts are secrets too: the AWS secret key beside its key ID
  const marks = read.hits.flatMap((h): LineMark[] => [
    h,
    ...h.componentLines.map((c) => ({ ...c, ruleId: h.ruleId })),
  ]);
  const redacted = redactLines(text, marks);
  if (redacted === null) return failed("Betterleaks reported lines outside the text");
  const lines = new Set(marks.flatMap((m) => range(m.startLine, Math.max(m.startLine, m.endLine))));
  return { ok: true, text: redacted, redactedLines: lines.size };
}

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
