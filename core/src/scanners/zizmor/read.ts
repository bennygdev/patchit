import type { ZizmorSeverity } from "../../findings/schema.ts";
import { classifyZizmor, type RunFailure } from "../run/exit-codes.ts";
import type { Ran } from "../run/launch.ts";
import { type HitContext, mergeHits, toHit, type ZizmorHit } from "./findings.ts";
import { parseZizmorJson } from "./json.ts";
import { hasNotParsed, type ListInputs, type NotParsed, resolveNotParsed } from "./not-parsed.ts";
import { readStderr } from "./stderr.ts";

export const NONE_PARSED = "no workflow file could be parsed";

export type LaneFailure = RunFailure | "bad_output" | "refused" | "start_failed";

// DESIGN.md §5.8: done, not checked or failed; `dropped` counts results outside the scan root
export type ZizmorLane =
  | {
      readonly state: "done";
      readonly hits: ZizmorHit[];
      readonly highest: ZizmorSeverity | null;
      readonly notParsed: NotParsed;
      readonly dropped: number;
    }
  | {
      readonly state: "not_checked";
      readonly reason: string;
      readonly notParsed: NotParsed;
      readonly nothingToScan: boolean;
    }
  | {
      readonly state: "failed";
      readonly failure: LaneFailure;
      readonly message: string;
      readonly action: "retry" | "reinstall" | null;
    }
  | { readonly state: "cancelled" };

export type ReadContext = HitContext & { readonly listInputs?: ListInputs };

const failed = (failure: LaneFailure, message: string): ZizmorLane => ({
  state: "failed",
  failure,
  message,
  action: failure === "patchit_bug" ? null : "retry",
});

// DESIGN.md §5.7: the exit code first, then stderr's skipped files, then the JSON on stdout
export async function readZizmorRun(ran: Ran, ctx: ReadContext): Promise<ZizmorLane> {
  const exit = classifyZizmor(ran);
  if (exit.kind === "failed") return failed(exit.failure, exit.message);

  const facts = readStderr(ran.result.stderr, ctx.scanRoot, ctx.platform);
  const notParsed = await resolveNotParsed(facts, ctx.scanRoot, ctx.listInputs);
  if (exit.kind === "not_checked") {
    const unread = hasNotParsed(notParsed);
    return {
      state: "not_checked",
      reason: unread ? NONE_PARSED : exit.reason,
      notParsed,
      nothingToScan: !unread,
    };
  }

  const parsed = parseZizmorJson(ran.result.stdout);
  if (!parsed.ok) return failed("bad_output", parsed.error);
  const highest = exit.kind === "findings" ? exit.highest : null;
  if (highest !== null && parsed.value.length === 0) {
    return failed("bad_output", "zizmor reported findings but listed none");
  }
  const hits: ZizmorHit[] = [];
  for (const result of parsed.value) {
    const hit = toHit(result, ctx);
    if (hit !== null) hits.push(hit);
  }
  const merged = mergeHits(hits);
  return {
    state: "done",
    hits: merged,
    highest,
    notParsed,
    dropped: parsed.value.length - hits.length,
  };
}
