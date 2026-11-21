import { storedExplanation } from "@patchit/core/ai/explanations";
import type { PassClock } from "@patchit/core/ai/pass/clock";
import { createPassRunner, type PassRunner } from "@patchit/core/ai/pass/runner";
import { isActive, type PassState } from "@patchit/core/ai/pass/state";
import type { PassRef, PassStore } from "@patchit/core/ai/pass/step";
import { type AiService, createAiService } from "@patchit/core/ai/service";
import type { RunMode } from "@patchit/core/api/common";
import type { KeyStore } from "@patchit/core/keys/store";
import type { Net } from "@patchit/core/net/client";
import type { ScanScanners } from "@patchit/core/scan/types";
import { redactWithBetterleaks } from "@patchit/core/scanners/betterleaks/redact";
import type { ScanEvents } from "../scans/events.ts";
import type { Store } from "../store/store.ts";
import { loadRepo, type ReadDeps, readScan } from "./reads.ts";
import type { ScannerService } from "./scanners.ts";
import type { SettingsService } from "./settings.ts";
import { aiStatusOf, scanDetailOf } from "./views.ts";

export type AiWiring = {
  readonly service: AiService;
  readonly runner: PassRunner;
  // Follows a scan's stream again while its pass works, so ai.progress reaches the browser
  follow(ref: PassRef): Promise<void>;
  // At start-up: passes that were running, queued, paused or waiting carry on (DESIGN.md §10.7)
  restoreAll(): Promise<void>;
};

export type AiOptions = {
  readonly mode: RunMode;
  readonly store: Store;
  readonly settings: SettingsService;
  readonly keys: KeyStore;
  readonly net: Net;
  readonly scanners: ScannerService;
  readonly events: ScanEvents;
  readonly reads: ReadDeps;
  readonly clock: PassClock;
  readonly redact?: ScanScanners["redact"];
};

// The stream ends when the pass does, or waits for the user's OK (DESIGN.md §16.10)
const streamEnds = (s: PassState): boolean => !isActive(s);

export function createAiWiring(options: AiOptions): AiWiring {
  const { store, events, scanners } = options;
  const redactWith = options.redact ?? redactWithBetterleaks;
  const service = createAiService({
    mode: options.mode,
    settings: async () => options.settings.current().ai,
    keys: options.keys,
    fetchFor: (purpose) => options.net.forPurpose(purpose),
    redact: (text) =>
      redactWith(text, {
        pins: scanners.pins,
        platform: scanners.platform,
        scannersDir: scanners.scannersDir,
      }),
    installId: options.settings.current().installId,
    now: () => options.reads.now(),
  });

  const latest = new Map<string, PassState>();
  const follow = async (ref: PassRef): Promise<void> => {
    if (events.live(ref.scanId) !== null) return;
    const read = await store.scans.get(ref.repoId, ref.scanId);
    if (read.kind === "ok") events.open(scanDetailOf(read.value, null));
  };

  const passStore: PassStore = {
    async loadPass(ref) {
      const read = await store.scans.get(ref.repoId, ref.scanId);
      return read.kind === "ok" ? read.value.ai : null;
    },
    async savePass(ref, state) {
      latest.set(ref.scanId, state);
      await store.scans.updateAiPass(ref.repoId, ref.scanId, () => state);
    },
    async units(ref) {
      const data = await loadRepo(store, ref.repoId);
      const scan = data?.scans.find((s) => s.id === ref.scanId);
      if (data === null || scan === undefined) return null;
      const read = await readScan(data, scan, options.reads);
      return read.read.units.flatMap((u) => {
        const input = read.inputs.get(u.unitId);
        return input === undefined ? [] : [{ unitId: u.unitId, input }];
      });
    },
    async readExplanation(repoId, unitId) {
      const record = await store.explanations.getUnit(repoId, unitId);
      const parsed = storedExplanation.safeParse(record);
      return parsed.success ? parsed.data : null;
    },
    async writeExplanation(repoId, unitId, record) {
      await store.explanations.putUnit(repoId, unitId, record);
    },
  };

  const runner = createPassRunner({
    service,
    settings: async () => options.settings.current().ai,
    store: passStore,
    clock: options.clock,
    // Called right after each save, with the state just saved
    onProgress: (ref, progress) => {
      const state = latest.get(ref.scanId);
      if (state === undefined) return;
      const send = () => {
        const data = { ...aiStatusOf(state), currentUnitId: progress.currentUnitId };
        events.publish(ref.scanId, { event: "ai.progress", data });
        if (!streamEnds(state)) return;
        events.end(ref.scanId);
        latest.delete(ref.scanId);
      };
      if (events.live(ref.scanId) !== null || streamEnds(state)) send();
      else void follow(ref).then(send, () => undefined);
    },
  });

  return {
    service,
    runner,
    follow,
    async restoreAll() {
      const { scans } = await store.scans.all();
      for (const scan of scans) {
        if (scan.status !== "done") continue;
        if (!isActive(scan.ai) && scan.ai.state !== "awaiting_consent") continue;
        await runner.restore({ repoId: scan.repoId, scanId: scan.id });
      }
    },
  };
}
