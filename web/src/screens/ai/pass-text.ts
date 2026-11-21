import type { AiPassStatus } from "@patchit/core/api/scans";

// DESIGN.md §10.7 (default): "Explain the rest" raises a scan's cap by this many units
export const EXPLAIN_MORE_UNITS = 50;

export type PassAction = "review" | "stop" | "resume" | "explain_more" | "settings";

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

// The server counts declined and failed units in `done`, so they're shown as part of it
export function passTally(ai: AiPassStatus): string {
  const tally = `AI explanations ${ai.done} of ${ai.total}`;
  const extra = [
    ai.declined > 0 ? `${ai.declined} declined` : "",
    ai.failed > 0 ? `${ai.failed} failed` : "",
  ].filter(Boolean);
  return extra.length > 0 ? `${tally} (${extra.join(", ")})` : tally;
}

export const remainingOf = (ai: AiPassStatus): number => ai.remaining ?? 0;

// One line per state of the pass (DESIGN.md §10.7); `time` formats pausedUntil
export function passText(ai: AiPassStatus, time: (iso: string) => string): string {
  const tally = passTally(ai);
  const why = ai.error?.message;
  switch (ai.state) {
    case "off":
      return "Not run: Explain automatically is off in Settings";
    case "no_provider":
      return "Not run: no AI provider chosen";
    case "awaiting_consent":
      return "Waiting for you to check what will be sent";
    case "queued":
      return "Queued";
    case "running":
      return tally;
    case "paused_rate_limit":
      return `${tally}. Paused by the provider's rate limit until ${ai.pausedUntil ? time(ai.pausedUntil) : "later"}`;
    case "done": {
      const left = remainingOf(ai);
      const over = `${plural(left, "unit")} over this scan's limit`;
      if (ai.total === 0) return left > 0 ? `Not run: ${over}` : "Nothing to explain";
      return left > 0 ? `${tally}. ${over}` : tally;
    }
    case "stopped":
      return why ? `${tally}. Stopped: ${why}` : `${tally}. Stopped`;
    case "failed":
      return `${tally}. Stopped: ${why ?? "the provider rejected the key"}`;
  }
}

export function passActions(ai: AiPassStatus): PassAction[] {
  switch (ai.state) {
    case "off":
    case "no_provider":
      return ["settings"];
    case "awaiting_consent":
      return ["review", "stop"];
    case "queued":
    case "running":
    case "paused_rate_limit":
      return ["stop"];
    case "done":
      return remainingOf(ai) > 0 ? ["explain_more"] : [];
    case "stopped":
      return ["resume"];
    case "failed":
      return ["resume", "settings"];
  }
}

export function explainMoreLabel(remaining: number): string {
  return remaining <= EXPLAIN_MORE_UNITS
    ? `Explain the rest (${remaining})`
    : `Explain ${EXPLAIN_MORE_UNITS} more (${remaining} left)`;
}

// The bar's fill from 0 to 1, or null when there's nothing to show
export function passProgress(ai: AiPassStatus): number | null {
  if (ai.total === 0 || ai.state === "off" || ai.state === "no_provider") return null;
  return Math.min(1, ai.done / ai.total);
}
