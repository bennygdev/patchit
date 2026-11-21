import type { PassClock } from "@patchit/core/ai/pass/clock";
import type { RunMode } from "@patchit/core/api/common";
import type { Sleep } from "@patchit/core/github/device-flow";
import type { KeyBackend } from "@patchit/core/keys/backend";
import type { KeyStore } from "@patchit/core/keys/store";
import type { Net } from "@patchit/core/net/client";
import type { ScanScanners } from "@patchit/core/scan/types";
import type { Pins } from "@patchit/core/scanners/install/pins";
import type { HostInfo } from "@patchit/core/scanners/install/platform";
import type { GitBinary } from "@patchit/core/scanners/run/git";
import type { RunnerDeps } from "@patchit/core/scanners/run/launch";
import type { ThreatData } from "@patchit/core/threat/threat-data";
import type { DailyJob } from "../daily/job.ts";
import type { Timers } from "../daily/types.ts";
import type { ScanEvents } from "../scans/events.ts";
import type { ScanManager } from "../scans/manager.ts";
import type { Store } from "../store/store.ts";
import type { AiWiring } from "./ai.ts";
import type { GithubServices } from "./github.ts";
import type { ReadDeps } from "./reads.ts";
import type { ScannerService } from "./scanners.ts";
import type { SettingsService } from "./settings.ts";
import type { Uploads } from "./uploads.ts";

// What route factories are given, composed once at start-up
export type Services = {
  readonly version: string;
  readonly mode: RunMode;
  readonly platform: NodeJS.Platform;
  readonly dataDir: string;
  // DESIGN.md §17.1: the one outgoing client, told the run mode for host.docker.internal
  readonly net: Net;
  readonly now: () => number;
  readonly newId: () => string;
  readonly store: Store;
  readonly settings: SettingsService;
  readonly keys: KeyStore;
  // npx with a working OS keychain; Docker keeps keys in memory (DESIGN.md §11.2)
  readonly keychain: boolean;
  readonly github: GithubServices;
  readonly threat: ThreatData;
  readonly scanners: ScannerService;
  readonly git: GitBinary | null;
  readonly gitVersion: string | null;
  readonly uploads: Uploads;
  readonly events: ScanEvents;
  readonly scans: ScanManager;
  readonly ai: AiWiring;
  readonly daily: DailyJob;
  readonly reads: ReadDeps;
  readonly log: (line: string) => void;
  // DESIGN.md §10.7 and §14: restored AI passes and the daily job, after the server listens
  start(): Promise<void>;
  close(): Promise<void>;
};

// Everything that differs between the real server and a test, injected here
export type ServiceOptions = {
  readonly mode: RunMode;
  readonly platform: NodeJS.Platform;
  readonly version: string;
  readonly dataDir: string;
  readonly tmpRoot: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch: typeof fetch;
  readonly keychain: KeyBackend | null;
  readonly secretsDir: string | null;
  readonly scannersDir: string;
  readonly pins: Pins;
  readonly host: HostInfo;
  readonly git: GitBinary | null;
  readonly gitVersion: string | null;
  readonly hostname: string;
  readonly pid: number;
  readonly now: () => number;
  readonly log: (line: string) => void;
  // DESIGN.md §12.4: another patchit took the data folder; this one must stop writing
  readonly onLockLost: () => void;
  readonly newId?: () => string;
  readonly sleep?: Sleep;
  readonly threat?: ThreatData;
  readonly scannerService?: ScannerService;
  readonly scanScanners?: Partial<ScanScanners>;
  readonly runner?: RunnerDeps;
  readonly passClock?: PassClock;
  readonly dailyTimers?: Timers;
  readonly heartbeatMs?: number;
};
