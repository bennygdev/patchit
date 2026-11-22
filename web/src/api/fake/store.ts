import type { Explanation } from "@patchit/core/api/ai";
import type { TierCounts } from "@patchit/core/api/common";
import type { FindingView, UnitView } from "@patchit/core/api/findings";
import type { GithubStatus } from "@patchit/core/api/github";
import type { KeysResponse } from "@patchit/core/api/keys";
import type { RepoSummary } from "@patchit/core/api/repos";
import type { ScanDetail, ScanSummary } from "@patchit/core/api/scans";
import type { Settings } from "@patchit/core/api/settings";
import { tabOf } from "../../lib/findings.ts";
import { explanations } from "./ai.ts";
import { checkoutFindings } from "./findings.ts";
import { repoIds } from "./ids.ts";
import { fakeCounts, finishedDetail, repos, scans } from "./repos.ts";
import type { AiOutcome } from "./scenario.ts";
import { connectedGithub, initialKeys, initialSettings } from "./system.ts";
import { checkoutUnits } from "./units.ts";

export type Flow = { id: string; startedAt: number; expiresAt: number; cancelled: boolean };

export type Store = {
  repos: RepoSummary[];
  scans: ScanSummary[];
  details: Map<string, ScanDetail>;
  findings: Map<string, FindingView[]>;
  units: Map<string, UnitView[]>;
  explanations: Map<string, Explanation>;
  settings: Settings;
  keys: KeysResponse["keys"];
  github: GithubStatus;
  flows: Map<string, Flow>;
  // The unit whose prompt was opened last: a fake "Rescan to verify" marks it fixed
  lastPromptUnitId: string | null;
  compatibleKeyUrl: string | null;
};

const clone = <T>(value: T): T => structuredClone(value);

export function createStore(): Store {
  return {
    repos: clone(repos),
    scans: clone(scans),
    details: new Map(scans.map((s) => [s.id, finishedDetail(clone(s))])),
    findings: new Map([[repoIds.checkout, clone(checkoutFindings)]]),
    units: new Map([[repoIds.checkout, clone(checkoutUnits)]]),
    explanations: new Map(Object.entries(clone(explanations))),
    settings: clone(initialSettings),
    keys: clone(initialKeys),
    github: clone(connectedGithub),
    flows: new Map(),
    lastPromptUnitId: null,
    compatibleKeyUrl: null,
  };
}

// The original rank order, so a finding that comes back to Open slots in where it was
const baseOrder = new Map(checkoutFindings.map((f, i) => [f.fingerprint, i]));
const allUnits = new Map(checkoutUnits.map((u) => [u.unitId, u]));

// Ranks and units follow the Open tab (DESIGN.md §3.5, §3.12): renumber after any change
export function rerank(store: Store, repoId: string): void {
  const findings = store.findings.get(repoId) ?? [];
  const open = findings
    .filter((f) => tabOf(f) === "open")
    .sort((a, b) => (baseOrder.get(a.fingerprint) ?? 0) - (baseOrder.get(b.fingerprint) ?? 0));
  for (const f of findings) f.rank = null;
  open.forEach((f, i) => {
    f.rank = i + 1;
  });
  const units: UnitView[] = [];
  for (const f of open) {
    const known = units.find((u) => u.unitId === f.unitId);
    if (known) {
      known.fingerprints.push(f.fingerprint);
      continue;
    }
    const base = allUnits.get(f.unitId);
    if (base) units.push({ ...clone(base), rank: f.rank, fingerprints: [f.fingerprint] });
  }
  for (const u of units) {
    const e = store.explanations.get(u.unitId);
    if (e)
      u.explanation = {
        state: e.state,
        provider: e.provider,
        model: e.model,
        createdAt: e.createdAt,
      };
  }
  store.units.set(repoId, units);
  const repo = store.repos.find((r) => r.id === repoId);
  if (repo) {
    const tiers: Partial<TierCounts> = {};
    for (const f of open) tiers[f.tier] = (tiers[f.tier] ?? 0) + 1;
    const newCount = open.filter((f) => f.newSinceLast).length;
    repo.counts = fakeCounts(newCount, tiers, repo.counts?.firstScan ?? true);
    if (repo.lastScan) repo.lastScan.counts = repo.counts;
  }
}

// The AI switch in the prototype panel sets what Settings would hold after that choice
export function applyAiOutcome(store: Store, outcome: AiOutcome): void {
  const ai = store.settings.ai;
  const anthropic = { provider: "anthropic", baseUrl: "https://api.anthropic.com" } as const;
  ai.autoExplain = outcome !== "auto_off";
  if (outcome === "no_provider") {
    Object.assign(ai, { provider: null, model: null, baseUrl: null, consents: [] });
    return;
  }
  if (outcome === "training_tier") {
    Object.assign(ai, {
      provider: "gemini",
      model: "gemini-3-flash",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
      geminiTier: "free",
      consents: [],
    });
    const gemini = store.keys.find((k) => k.name === "gemini");
    if (gemini) Object.assign(gemini, { set: true, source: "keychain" });
    return;
  }
  Object.assign(ai, { ...anthropic, model: "claude-haiku-5-5" });
  ai.consents =
    outcome === "ask_first"
      ? []
      : [{ ...anthropic, trainsOnInput: false, grantedAt: "2026-11-04T09:30:00Z" }];
}

export function trainsOnInput(settings: Settings): boolean {
  const { provider, geminiTier, customTrainsOnInput } = settings.ai;
  if (provider === "gemini") return geminiTier === "free";
  if (provider === "openai-compatible") return customTrainsOnInput;
  return false;
}

export function consentNeeded(settings: Settings): boolean {
  const { provider, baseUrl, consents } = settings.ai;
  const trains = trainsOnInput(settings);
  return !consents.some(
    (c) => c.provider === provider && c.baseUrl === baseUrl && c.trainsOnInput === trains,
  );
}
