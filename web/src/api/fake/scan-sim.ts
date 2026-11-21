import type { ScanEvent } from "@patchit/core/api/events";
import type { AiPassStatus, LaneStatus, ScanDetail } from "@patchit/core/api/scans";
import type { ScanOutcome } from "./scenario.ts";

export type LaneCounts = { osv: number; betterleaks: number; history: number; zizmor: number };

export type SimOptions = {
  tickMs: number;
  outcome: ScanOutcome;
  counts: LaneCounts;
  // The pass's first state once the scanners finish (DESIGN.md §10.6, §10.7)
  aiStart: AiPassStatus["state"];
  aiUnits: string[];
  // The units this scan may send, as ai.maxUnitsPerScan plus each "Explain the rest"
  aiLimit: number;
  rateLimited: boolean;
  skipScanners: boolean;
  // Sent as lane.status once the code is in, as the real server does (its snapshot has none)
  lanes: LaneStatus[];
};

export type SimHooks = {
  emit(event: ScanEvent): void;
  onScanDone(detail: ScanDetail): void;
  onUnitExplained(unitId: string, declined: boolean): void;
};

export type SimControl = {
  cancel(): void;
  consentGiven(): void;
  stopAi(): void;
};

const now = () => new Date().toISOString();

const FAILURES: Partial<Record<ScanOutcome, LaneStatus["error"]>> = {
  osv_timeout: {
    message: "OSV-Scanner didn't finish within 10 minutes, so its results were left out.",
    action: "retry",
  },
  offline_missing: {
    message: "Offline mode is on, but the npm database hasn't been downloaded yet.",
    action: "download_offline",
  },
};

// Plays one scan as SSE events would arrive (DESIGN.md §8, §16.10), on a timer
export function runScanSim(detail: ScanDetail, options: SimOptions, hooks: SimHooks): SimControl {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let stopped = false;
  let aiIndex = detail.ai.done;

  const at = (ticks: number, step: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!stopped) step();
    }, ticks * options.tickMs);
    timers.add(timer);
  };
  const clear = () => {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  };
  const end = () => {
    hooks.emit({ event: "stream.end", data: {} });
    stopped = true;
    clear();
  };

  const setLane = (lane: LaneStatus["lane"], patch: Partial<LaneStatus>) => {
    const index = detail.lanes.findIndex((l) => l.lane === lane);
    const current = detail.lanes[index];
    if (!current) return;
    const next = { ...current, ...patch };
    detail.lanes[index] = next;
    hooks.emit({ event: "lane.status", data: next });
  };

  // Like the server, `done` counts declined and failed units too
  const setAi = (patch: Partial<AiPassStatus>, currentUnitId: string | null = null) => {
    const total = Math.min(options.aiUnits.length, options.aiLimit);
    const remaining = options.aiUnits.length - aiIndex;
    detail.ai = { ...detail.ai, total, remaining, error: null, ...patch };
    hooks.emit({ event: "ai.progress", data: { ...detail.ai, currentUnitId } });
  };

  const setStatus = (status: ScanDetail["status"]) => {
    detail.status = status;
    hooks.emit({ event: "scan.status", data: { status, at: now() } });
  };

  const explainNext = () => {
    const unitId = options.aiUnits[aiIndex];
    if (unitId === undefined || aiIndex >= options.aiLimit) {
      setAi({ state: "done" });
      end();
      return;
    }
    if (options.rateLimited && aiIndex === 2 && detail.ai.state !== "paused_rate_limit") {
      setAi({
        state: "paused_rate_limit",
        pausedUntil: new Date(Date.now() + 30_000).toISOString(),
      });
      at(40, () => {
        setAi({ state: "running", pausedUntil: null });
        explainNext();
      });
      return;
    }
    setAi({ state: "running" }, unitId);
    at(12, () => {
      const declined = aiIndex === 0 && options.aiUnits.length > 1;
      hooks.onUnitExplained(unitId, declined);
      aiIndex += 1;
      const counts = {
        done: detail.ai.done + 1,
        declined: detail.ai.declined + (declined ? 1 : 0),
      };
      setAi(counts, unitId);
      explainNext();
    });
  };

  const startAi = () => {
    if (options.aiUnits.length === 0 || options.aiStart === "off") {
      setAi({ state: options.aiUnits.length === 0 ? "done" : "off" });
      end();
      return;
    }
    if (options.aiStart === "no_provider") {
      setAi({ state: "no_provider" });
      end();
      return;
    }
    if (options.aiStart === "awaiting_consent") {
      setAi({ state: "awaiting_consent", firstUnitId: options.aiUnits[aiIndex] ?? null });
      end();
      return;
    }
    setAi({ state: "queued" });
    at(4, explainNext);
  };

  const finishScanners = () => {
    detail.finishedAt = now();
    setStatus("done");
    hooks.onScanDone(detail);
    hooks.emit({ event: "scan.done", data: { status: "done", counts: detail.counts } });
    at(4, startAi);
  };

  const runScanners = () => {
    for (const lane of options.lanes) {
      detail.lanes.push(lane);
      hooks.emit({ event: "lane.status", data: lane });
    }
    const started = now();
    for (const lane of ["osv", "betterleaks", "zizmor"] as const) {
      setLane(lane, { state: "running", startedAt: started });
    }
    const zizmorNotChecked =
      options.outcome === "no_workflows" || options.outcome === "zizmor_unparsed";
    at(14, () =>
      setLane(
        "zizmor",
        zizmorNotChecked
          ? {
              state: "not_checked",
              findings: null,
              reason:
                options.outcome === "no_workflows"
                  ? "No workflows, actions, Dependabot or pre-commit files"
                  : "No workflow file could be parsed",
              notParsed:
                options.outcome === "zizmor_unparsed"
                  ? [".github/workflows/release.yml", ".github/workflows/ci.yml"]
                  : [],
              finishedAt: now(),
            }
          : { state: "done", findings: options.counts.zizmor, finishedAt: now() },
      ),
    );
    at(22, () =>
      setLane("betterleaks", {
        state: "done",
        findings: options.counts.betterleaks,
        finishedAt: now(),
      }),
    );
    const failure = FAILURES[options.outcome];
    at(32, () =>
      setLane(
        "osv",
        failure
          ? { state: "failed", findings: null, error: failure, finishedAt: now() }
          : { state: "done", findings: options.counts.osv, finishedAt: now() },
      ),
    );
    if (detail.source.history) {
      at(34, () => setLane("betterleaks-history", { state: "running", startedAt: now() }));
      at(48, () =>
        setLane("betterleaks-history", {
          state: "done",
          findings: options.counts.history,
          finishedAt: now(),
        }),
      );
      at(50, finishScanners);
    } else {
      at(33, () =>
        setLane("betterleaks-history", {
          state: "not_checked",
          findings: null,
          reason: "History not asked for",
        }),
      );
      at(35, finishScanners);
    }
  };

  const bringSourceIn = () => {
    setStatus("running");
    if (detail.source.kind !== "github") {
      at(2, runScanners);
      return;
    }
    const total = 4_318_208;
    const steps = options.outcome === "source_failed" ? 2 : 4;
    for (let i = 1; i <= steps; i += 1) {
      at(i * 3, () =>
        hooks.emit({
          event: "source.progress",
          data: {
            phase: "download",
            bytes: Math.round((total * i) / 4),
            entries: 0,
            totalBytes: total,
          },
        }),
      );
    }
    if (options.outcome === "source_failed") {
      at(9, () => {
        detail.error = {
          code: "upstream_error",
          message:
            "GitHub stopped sending the repository archive. Check your connection, then try again.",
        };
        detail.finishedAt = now();
        setStatus("failed");
        hooks.onScanDone(detail);
        hooks.emit({ event: "scan.done", data: { status: "failed", counts: null } });
        end();
      });
      return;
    }
    at(14, () =>
      hooks.emit({
        event: "source.progress",
        data: { phase: "extract", bytes: total, entries: 1873, totalBytes: total },
      }),
    );
    at(16, runScanners);
  };

  if (options.skipScanners) at(1, startAi);
  else at(3, bringSourceIn);

  return {
    cancel() {
      clear();
      detail.finishedAt = now();
      setStatus("cancelled");
      hooks.onScanDone(detail);
      hooks.emit({ event: "scan.done", data: { status: "cancelled", counts: null } });
      end();
    },
    consentGiven() {
      stopped = false;
      setAi({ state: "queued", firstUnitId: null });
      at(4, explainNext);
    },
    stopAi() {
      clear();
      setAi({ state: "stopped" });
      end();
    },
  };
}
