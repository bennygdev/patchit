import type { ScanEvent } from "@patchit/core/api/events";
import type {
  AiPassStatus,
  LaneStatus,
  ScanDetail,
  ScanSummary,
  StartScanRequest,
  StartScanResponse,
} from "@patchit/core/api/scans";
import type { ApiClient, ApiResult, ScanEventListener } from "../client.ts";
import type { FakeContext } from "./client.ts";
import { fakeCounts, scanData, versions } from "./repos.ts";
import { runScanSim, type SimControl } from "./scan-sim.ts";
import { getScenario } from "./scenario.ts";
import { consentNeeded, rerank } from "./store.ts";

type ScanMethods = Pick<
  ApiClient,
  "startScan" | "listScans" | "getScan" | "cancelScan" | "watchScan" | "resumeAi" | "stopAi"
>;

type Live = { control: SimControl; listeners: Set<ScanEventListener>; open: boolean };

const queuedLane = (
  lane: LaneStatus["lane"],
  scanner: LaneStatus["scanner"],
  version: string,
): LaneStatus => ({
  lane,
  scanner,
  version,
  state: "queued",
  findings: null,
  partial: false,
  reason: null,
  error: null,
  notParsed: [],
  notParsedUnnamed: 0,
  startedAt: null,
  finishedAt: null,
});

const toSummary = (d: ScanDetail): ScanSummary => ({
  id: d.id,
  repoId: d.repoId,
  status: d.status,
  trigger: d.trigger,
  startedAt: d.startedAt,
  finishedAt: d.finishedAt,
  source: { ...d.source },
  counts: d.counts ? { ...d.counts } : null,
  error: d.error ? { ...d.error } : null,
});

type ScansApi = {
  api: ScanMethods;
  resumeWaiting(): void;
  // A finished upload scans its repository, which a plain start refuses after the first scan
  scanUpload: ScanMethods["startScan"];
};

export function scansApi(ctx: FakeContext): ScansApi {
  const { store } = ctx;
  const live = new Map<string, Live>();
  const limits = new Map<string, number>();

  const broadcast = (scanId: string, event: ScanEvent) => {
    const entry = live.get(scanId);
    if (!entry) return;
    for (const listener of entry.listeners) listener(structuredClone(event));
    if (event.event === "stream.end") {
      entry.listeners.clear();
      entry.open = false;
    }
  };

  // As the server decides it: what a queued scan shows, then how the pass starts
  const aiPlanned = (): AiPassStatus["state"] => {
    const { ai } = store.settings;
    if (!ai.autoExplain) return "off";
    return ai.provider ? "queued" : "no_provider";
  };
  const aiStart = (): AiPassStatus["state"] => {
    const planned = aiPlanned();
    return planned === "queued" && consentNeeded(store.settings) ? "awaiting_consent" : planned;
  };

  // A finished scan updates its repository, and lanes that didn't finish carry findings forward
  const onScanDone = (detail: ScanDetail, verifyUnitId: string | null) => {
    const repo = store.repos.find((r) => r.id === detail.repoId);
    const findings = store.findings.get(detail.repoId) ?? [];
    if (detail.status === "done") {
      detail.data = { ...scanData, osv: detail.data.osv };
      const laneOf = { package: "osv", secret: "betterleaks", workflow: "zizmor" } as const;
      for (const f of findings) {
        const lane = detail.lanes.find((l) => l.lane === laneOf[f.kind]);
        f.notCheckedInLatest = lane?.state !== "done";
        // A waiting "Mark done" was a real fix in the fake: a scan that checks it finds it gone
        const markFixed = f.done?.state === "waiting" && lane?.state === "done";
        if ((verifyUnitId && f.unitId === verifyUnitId && f.rank !== null) || markFixed) {
          Object.assign(f, { lifecycle: "not_observed", newSinceLast: false, done: null });
        }
      }
      rerank(store, detail.repoId);
      const firstScan = !store.scans.some(
        (s) => s.repoId === detail.repoId && s.status === "done" && s.id !== detail.id,
      );
      if (repo?.counts) repo.counts = { ...repo.counts, firstScan };
      detail.counts = repo?.counts ?? fakeCounts(0, {}, firstScan);
    }
    const summary = store.scans.find((s) => s.id === detail.id);
    if (summary) Object.assign(summary, toSummary(detail));
    if (repo && detail.status === "done" && summary) repo.lastScan = summary;
  };

  const startSim = (detail: ScanDetail, skipScanners: boolean, verifyUnitId: string | null) => {
    const scenario = getScenario();
    const findings = store.findings.get(detail.repoId) ?? [];
    const count = (kind: string) =>
      findings.filter(
        (f) => f.kind === kind && f.lifecycle !== "not_observed" && f.lifecycle !== "resolved",
      ).length;
    const units = (store.units.get(detail.repoId) ?? []).map((u) => u.unitId);
    const control = runScanSim(
      detail,
      {
        tickMs: ctx.options.tickMs,
        outcome: scenario.scan,
        counts: {
          osv: count("package"),
          betterleaks: count("secret"),
          history: count("secret"),
          zizmor: count("workflow"),
        },
        aiStart: skipScanners ? "queued" : aiStart(),
        aiUnits: units,
        aiLimit: limits.get(detail.id) ?? store.settings.ai.maxUnitsPerScan,
        rateLimited: scenario.ai === "rate_limited",
        skipScanners,
        lanes: [
          queuedLane("osv", "osv-scanner", versions.osv),
          queuedLane("betterleaks", "betterleaks", versions.betterleaks),
          queuedLane("betterleaks-history", "betterleaks", versions.betterleaks),
          queuedLane("zizmor", "zizmor", versions.zizmor),
        ],
      },
      {
        emit: (event) => broadcast(detail.id, event),
        onScanDone: (d) => onScanDone(d, verifyUnitId),
        onUnitExplained: (unitId, declined) => {
          const e = store.explanations.get(unitId);
          const createdAt = new Date().toISOString();
          if (e) Object.assign(e, { state: declined ? "declined" : "current", createdAt });
          rerank(store, detail.repoId);
        },
      },
    );
    live.set(detail.id, { control, listeners: new Set(), open: true });
  };

  const queueScan = async (
    repoId: string,
    body: StartScanRequest,
    fromUpload: boolean,
  ): Promise<ApiResult<StartScanResponse>> => {
    const repo = store.repos.find((r) => r.id === repoId);
    if (!repo) return ctx.fail(404, "not_found", "That repository isn't saved any more.");
    if (repo.kind === "upload" && repo.lastScan && !fromUpload) {
      return ctx.fail(409, "reupload_required", "Pick the folder again to scan it again.");
    }
    // DESIGN.md §16.9: as the server refuses it
    if (body.history && !getScenario().git) {
      const message =
        "History scans need git, which patchit didn't find. Install git, or scan without history.";
      return ctx.fail(422, "invalid_state", message);
    }
    const running = store.scans.some(
      (s) => s.repoId === repoId && (s.status === "queued" || s.status === "running"),
    );
    if (running) {
      return ctx.fail(409, "scan_in_progress", "This repository is already being scanned.");
    }
    const id = crypto.randomUUID();
    const detail: ScanDetail = {
      id,
      repoId,
      status: "queued",
      trigger: body.trigger,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      source: {
        kind: repo.kind,
        label: repo.label,
        ref: repo.github ? (repo.github.ref ?? repo.github.defaultBranch) : null,
        commit: repo.lastScan?.source.commit ?? null,
        history: body.history,
      },
      counts: null,
      error: null,
      lanes: [],
      // Threat data is joined when the scan ends, so a queued scan has none yet
      data: { osv: { mode: store.settings.osv.mode, databaseAt: null }, kev: null, epss: null },
      repoConfigs: repo.lastScan ? (store.details.get(repo.lastScan.id)?.repoConfigs ?? []) : [],
      repoConfigsCount: repo.lastScan
        ? (store.details.get(repo.lastScan.id)?.repoConfigsCount ?? 0)
        : 0,
      skipped: [],
      skippedCount: 0,
      notes: [],
      ai: {
        state: aiPlanned(),
        provider: store.settings.ai.provider,
        model: store.settings.ai.model,
        done: 0,
        total: (store.units.get(repoId) ?? []).length,
        declined: 0,
        failed: 0,
        remaining: (store.units.get(repoId) ?? []).length,
        pausedUntil: null,
        firstUnitId: null,
        error: null,
      },
    };
    store.details.set(id, detail);
    store.scans.unshift(toSummary(detail));
    const verifyUnitId = body.trigger === "verify" ? (store.lastPromptUnitId ?? null) : null;
    startSim(detail, false, verifyUnitId);
    return ctx.reply({ scanId: id });
  };

  const api: ScanMethods = {
    startScan: (repoId, body) => queueScan(repoId, body, false),

    async listScans(repoId) {
      return ctx.reply({ scans: store.scans.filter((s) => s.repoId === repoId) });
    },

    async getScan(scanId) {
      const scan = store.details.get(scanId);
      if (!scan) return ctx.fail(404, "not_found", "There's no scan with that ID.");
      return ctx.reply({ scan });
    },

    async cancelScan(scanId) {
      const scan = store.details.get(scanId);
      const entry = live.get(scanId);
      if (!scan || !entry || (scan.status !== "queued" && scan.status !== "running")) {
        return ctx.fail(422, "invalid_state", "This scan has already finished.");
      }
      entry.control.cancel();
      return ctx.done();
    },

    watchScan(scanId, listener, onState = () => {}) {
      const detail = store.details.get(scanId);
      const entry = live.get(scanId);
      let closed = false;
      const relay = (event: ScanEvent) => {
        listener(event);
        if (event.event === "stream.end") onState({ kind: "ended" });
      };
      queueMicrotask(() => {
        if (closed) return;
        if (!detail) {
          const error = {
            code: "not_found" as const,
            message: "There's no scan with that ID.",
            details: [],
          };
          onState({ kind: "failed", failure: { status: 404, error } });
          return;
        }
        onState({ kind: "live" });
        relay({ event: "snapshot", data: structuredClone(detail) });
        if (entry?.open) entry.listeners.add(relay);
        else relay({ event: "stream.end", data: {} });
      });
      return () => {
        closed = true;
        entry?.listeners.delete(relay);
      };
    },

    async resumeAi(scanId, extraUnits) {
      const detail = store.details.get(scanId);
      if (detail?.status !== "done") {
        return ctx.fail(422, "invalid_state", "Only a finished scan's AI pass can be resumed.");
      }
      const limit = limits.get(scanId) ?? store.settings.ai.maxUnitsPerScan;
      limits.set(scanId, limit + extraUnits);
      if (live.get(scanId)?.open) return ctx.done();
      detail.ai = { ...detail.ai, state: "queued" };
      startSim(detail, true, null);
      return ctx.done();
    },

    async stopAi(scanId) {
      const entry = live.get(scanId);
      const detail = store.details.get(scanId);
      // A pass waiting for consent has no stream open, so it's stopped here
      if (detail && !entry?.open && detail.ai.state === "awaiting_consent") {
        detail.ai = { ...detail.ai, state: "stopped", firstUnitId: null };
        return ctx.done();
      }
      if (!entry?.open) return ctx.fail(422, "invalid_state", "The AI pass isn't running.");
      entry.control.stopAi();
      return ctx.done();
    },
  };

  // Consent resumes every pass that waits for it (DESIGN.md §16.13)
  const resumeWaiting = () => {
    for (const [scanId, entry] of live) {
      if (store.details.get(scanId)?.ai.state === "awaiting_consent") {
        entry.open = true;
        entry.control.consentGiven();
      }
    }
  };

  return { api, resumeWaiting, scanUpload: (repoId, body) => queueScan(repoId, body, true) };
}
