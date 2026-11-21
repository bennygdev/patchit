import { randomUUID } from "node:crypto";
import type { StoredFinding } from "@patchit/core/findings/schema";
import type { ThreatLookup } from "@patchit/core/threat/lookup";
import type { DailyStore, DailyThreat, EnqueueResult, Timers } from "../../../src/daily/types.ts";
import type { RepoFile } from "../../../src/store/repos.ts";
import { scanExample } from "../store/examples.ts";

// A fake clock whose timers fire only when the test moves time on
export class FakeTime {
  current: number;
  private pending: { at: number; run: () => void; id: number }[] = [];
  private nextId = 0;
  readonly timers: Timers = {
    set: (run, ms) => {
      const id = this.nextId++;
      this.pending.push({ at: this.current + ms, run, id });
      return () => {
        this.pending = this.pending.filter((t) => t.id !== id);
      };
    },
  };

  constructor(start = "2026-11-21T09:00:00.000Z") {
    this.current = new Date(start).getTime();
  }

  now = (): Date => new Date(this.current);

  get timerCount(): number {
    return this.pending.length;
  }

  get nextDelay(): number | null {
    const next = this.pending.map((t) => t.at).sort((a, b) => a - b)[0];
    return next === undefined ? null : next - this.current;
  }

  // Fires every timer due by then, earliest first, letting real I/O settle after each
  async advance(ms: number): Promise<void> {
    const target = this.current + ms;
    for (;;) {
      const due = this.pending.filter((t) => t.at <= target).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      this.pending = this.pending.filter((t) => t.id !== due.id);
      this.current = due.at;
      due.run();
      await settle();
    }
    this.current = target;
    await settle();
  }
}

export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 2));
}

// Checks after every turn of the event loop; the deadline only catches a hang, never a slow machine
const WAIT_DEADLINE_MS = 60_000;

export async function waitUntil(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + WAIT_DEADLINE_MS;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

export type Behaviour =
  | { kind: "done"; findings?: StoredFinding[] }
  | { kind: "failed"; message: string }
  | { kind: "cancelled" }
  | { kind: "refuse"; reason: Exclude<EnqueueResult, { ok: true }>["reason"] }
  | { kind: "throw" }
  | { kind: "held" }
  | { kind: "lost" };

// The scan manager's side: writes each scan's file like the real one, or holds it until released
export class FakeQueue {
  busy = false;
  readonly calls: { repoId: string; trigger: string; history: boolean; busy: boolean }[] = [];
  private held: (() => Promise<void>)[] = [];
  private readonly store: DailyStore;
  private readonly time: FakeTime;
  private readonly behaviour: (repoId: string) => Behaviour;

  constructor(
    store: DailyStore,
    time: FakeTime,
    behaviour: (repoId: string) => Behaviour = () => ({ kind: "done" }),
  ) {
    this.store = store;
    this.time = time;
    this.behaviour = behaviour;
  }

  get heldCount(): number {
    return this.held.length;
  }

  isBusy = (): boolean => this.busy || this.held.length > 0;

  enqueueScan = async (
    repoId: string,
    options: { trigger: "daily"; history: false },
  ): Promise<EnqueueResult> => {
    this.calls.push({ repoId, ...options, busy: this.isBusy() });
    const plan = this.behaviour(repoId);
    if (plan.kind === "refuse") return { ok: false, reason: plan.reason };
    if (plan.kind === "throw") throw new Error("C:\\Users\\someone\\secret path ghp_abc");
    const scanId = randomUUID();
    const write = async (status: "running" | "done" | "failed" | "cancelled"): Promise<void> => {
      const at = this.time.now().toISOString();
      const findings = plan.kind === "done" ? (plan.findings ?? []) : [];
      const error =
        plan.kind === "failed" ? { code: "scanner_unavailable", message: plan.message } : null;
      const scan = scanExample({ id: scanId, repoId, status, trigger: "daily", startedAt: at });
      await this.store.scans.put({
        ...scan,
        finishedAt: status === "running" ? null : at,
        findings,
        error,
      });
    };
    if (plan.kind === "lost") {
      await write("running");
      return { ok: true, scanId };
    }
    if (plan.kind === "held") {
      await write("running");
      this.held.push(() => write("done"));
      return { ok: true, scanId };
    }
    await write(plan.kind === "done" ? "done" : plan.kind);
    return { ok: true, scanId };
  };

  async releaseAll(): Promise<void> {
    const held = this.held;
    this.held = [];
    for (const finish of held) await finish();
  }
}

export class FakeThreat implements DailyThreat {
  refreshes = 0;
  fail = false;
  private readonly kevCves: readonly string[];

  constructor(kevCves: readonly string[] = []) {
    this.kevCves = kevCves;
  }

  refresh: DailyThreat["refresh"] = async () => {
    this.refreshes++;
    if (this.fail) throw new Error("network down");
    return { kev: "updated", epss: "not_modified" };
  };

  lookup = (): ThreatLookup => {
    const listed = new Set(this.kevCves);
    const kev = (cve: string) =>
      listed.has(cve) ? { dateAdded: "2026-11-01", ransomware: false } : null;
    return {
      available: { kev: true, epss: false },
      kev,
      epss: () => null,
      forIds: (ids) => ({ kev: ids.map(kev).find((k) => k !== null) ?? null, epss: null }),
    };
  };
}

export function uploadRepo(id: string, dailyRescan = true): RepoFile {
  return {
    schema: 1,
    id,
    kind: "upload",
    label: "uploaded-site",
    createdAt: "2026-11-03T08:00:00Z",
    dailyRescan,
    upload: { folderName: "uploaded-site" },
  };
}
