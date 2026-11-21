import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PassClock } from "@patchit/core/ai/pass/clock";
import type { RunMode } from "@patchit/core/api/common";
import { loadPins } from "@patchit/core/scanners/install/pins";
import type { GitBinary } from "@patchit/core/scanners/run/git";
import type { Timers } from "../../../src/daily/types.ts";
import { JSON_HEADERS, type TestApp, testApp } from "../../../src/http/test-app.ts";
import { openServices } from "../../../src/services/open.ts";
import type { Services } from "../../../src/services/services.ts";
import { composeRoutes } from "../../../src/start/compose.ts";
import {
  type FakeScannerService,
  type FakeThreat,
  fakeKeychain,
  fakeScannerService,
  fakeScanners,
  fakeThreat,
  type Lanes,
} from "./fakes.ts";
import { type FakeGithub, fakeGithub } from "./github.ts";
import { type FakeOllama, fakeOllama } from "./ollama.ts";

export type Api = {
  readonly s: Services;
  readonly app: TestApp;
  readonly root: string;
  readonly project: string;
  readonly tmp: string;
  readonly lanes: Lanes;
  readonly github: FakeGithub;
  readonly ollama: FakeOllama;
  readonly threat: FakeThreat;
  readonly scanners: FakeScannerService;
  readonly keychain: ReturnType<typeof fakeKeychain>;
  readonly lines: string[];
  readonly cookie: string;
  // A request from patchit's own tab, with the session; bodies are sent as JSON
  call(method: string, path: string, body?: unknown): Promise<Response>;
  close(): Promise<void>;
};

export type ApiOptions = {
  mode?: RunMode;
  files?: Record<string, string>;
  env?: Record<string, string>;
  git?: GitBinary | null;
  passClock?: PassClock;
  noKeychain?: boolean;
};

// A pass clock that never sleeps, so rate-limit back-offs end at once in tests
export const instantClock: PassClock = { now: () => new Date(), wait: async () => true };

// The daily job never starts by itself in a test; its 5-second polls come at once
const pollOnlyTimers: Timers = {
  set(run, ms) {
    if (ms <= 0 || ms > 10_000) return () => undefined;
    const handle = setTimeout(run, 1);
    return () => clearTimeout(handle);
  },
};

export async function openApi(o: ApiOptions = {}): Promise<Api> {
  const root = await mkdtemp(join(tmpdir(), "patchit-api-"));
  const project = join(root, "project");
  const tmp = join(root, "tmp");
  const dataDir = join(root, "data");
  await mkdir(tmp, { recursive: true });
  for (const [path, text] of Object.entries(o.files ?? { "README.md": "hello\n" })) {
    await mkdir(dirname(join(project, path)), { recursive: true });
    await writeFile(join(project, path), text);
  }
  const lanes: Lanes = { osv: [], tree: [], zizmor: [], hold: null };
  const github = fakeGithub();
  const ollama = fakeOllama();
  const threat = fakeThreat();
  const pins = await loadPins();
  const mode = o.mode ?? "npx";
  const scanners = fakeScannerService(pins, join(dataDir, "cache", "scanners"), mode === "npx");
  const keychain = fakeKeychain();
  const lines: string[] = [];
  const fetchFake: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    return ollama.handles(url) ? ollama.answer(request) : github.fetch(request);
  };
  const opened = await openServices({
    mode,
    platform: process.platform,
    version: "0.1.0",
    dataDir,
    tmpRoot: tmp,
    env: o.env ?? {},
    fetch: fetchFake,
    keychain: mode === "npx" && o.noKeychain !== true ? keychain : null,
    secretsDir: null,
    scannersDir: scanners.scannersDir,
    pins,
    host: { platform: "linux", arch: "x64", glibc: true },
    git: o.git ?? null,
    gitVersion: o.git ? "2.51.0" : null,
    hostname: "test-host",
    pid: 4242,
    now: Date.now,
    log: (line) => lines.push(line),
    onLockLost: () => lines.push("lock lost"),
    threat,
    scannerService: scanners,
    scanScanners: fakeScanners(lanes),
    passClock: o.passClock ?? instantClock,
    dailyTimers: pollOnlyTimers,
    sleep: async () => undefined,
  });
  if (!opened.ok) throw new Error(opened.message);
  const s = opened.services;
  await s.start();
  const app = await testApp({ routes: composeRoutes(s) });
  const cookie = await app.login();
  const call = (method: string, path: string, body?: unknown) => {
    const write = method === "POST" || method === "PUT" || method === "PATCH";
    const headers = { cookie, ...(write ? JSON_HEADERS : {}) };
    const init: RequestInit = { method, headers };
    if (write) init.body = JSON.stringify(body ?? {});
    return app.call(path, init);
  };
  return {
    s,
    app,
    root,
    project,
    tmp,
    lanes,
    github,
    ollama,
    threat,
    scanners,
    keychain,
    lines,
    cookie,
    call,
    async close() {
      await s.close();
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

export async function json<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

// Adds a local repository for the project folder and returns its ID
export async function addLocal(api: Api): Promise<string> {
  const res = await api.call("POST", "/api/repos", { kind: "local", path: api.project });
  if (res.status !== 201) throw new Error(`adding the folder answered ${res.status}`);
  return (await json<{ repo: { id: string } }>(res)).repo.id;
}

// Starts a scan and waits until it's stored as finished
export async function scanAndWait(api: Api, repoId: string, history = false): Promise<string> {
  const res = await api.call("POST", `/api/repos/${repoId}/scans`, { history, trigger: "user" });
  if (res.status !== 202) throw new Error(`starting a scan answered ${res.status}`);
  const { scanId } = await json<{ scanId: string }>(res);
  await api.s.scans.idle();
  await api.s.ai.runner.settled();
  return scanId;
}

export const tmpLeft = async (api: Api): Promise<string[]> => readdir(api.tmp);
