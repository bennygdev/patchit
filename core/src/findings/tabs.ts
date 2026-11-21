import type { Lifecycle, ReopenReason, Triage } from "../api/common.ts";
import type { LapseReason } from "./ignores.ts";
import type { StoredLifecycle } from "./schema.ts";

export type Tab = "open" | "ignored" | "suppressed" | "fixed";
export const TAB_ORDER: readonly Tab[] = ["open", "ignored", "suppressed", "fixed"];

export type ReadLifecycle = { lifecycle: Lifecycle; reopenReason: ReopenReason | null };

// DESIGN.md §3.7: read time adds resolved, and reopened when an ignore lapsed
export function readLifecycle(
  stored: StoredLifecycle,
  resolved: boolean,
  lapse: LapseReason | null,
): ReadLifecycle {
  if (stored === "not_observed") {
    return { lifecycle: resolved ? "resolved" : "not_observed", reopenReason: null };
  }
  if (lapse !== null) return { lifecycle: "reopened", reopenReason: lapse };
  if (stored === "reopened") return { lifecycle: "reopened", reopenReason: "seen_again" };
  return { lifecycle: stored, reopenReason: null };
}

export type TabInput = { lifecycle: Lifecycle; suppressed: boolean; activeIgnore: boolean };

// DESIGN.md §3.13: exactly one tab, checked as Fixed, Suppressed in code, Ignored, Open
export function tabOf(f: TabInput): Tab {
  if (f.lifecycle === "not_observed" || f.lifecycle === "resolved") return "fixed";
  if (f.suppressed) return "suppressed";
  if (f.activeIgnore) return "ignored";
  return "open";
}

export function triageOf(f: Omit<TabInput, "lifecycle">): Triage {
  if (f.suppressed) return "suppressed";
  if (f.activeIgnore) return "ignored";
  return "open";
}
