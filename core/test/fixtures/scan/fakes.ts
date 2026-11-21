import { randomInt } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { ReportedFinding } from "../../../src/findings/schema.ts";
import type {
  PipelineEvent,
  ScanDeps,
  ScanRequest,
  ScanScanners,
} from "../../../src/scan/types.ts";
import type { HistoryRequest } from "../../../src/scanners/betterleaks/history.ts";
import type { WorkingTreeRequest } from "../../../src/scanners/betterleaks/lane.ts";
import type {
  BetterleaksLane,
  BetterleaksRequest,
} from "../../../src/scanners/betterleaks/outcome.ts";
import { type Redaction, redactLines } from "../../../src/scanners/betterleaks/redact.ts";
import type { OsvLaneRequest, OsvLaneResult } from "../../../src/scanners/osv/lane.ts";
import type { WorkflowFinding, ZizmorHit } from "../../../src/scanners/zizmor/findings.ts";
import type { ZizmorLane } from "../../../src/scanners/zizmor/read.ts";
import type { ZizmorRequest } from "../../../src/scanners/zizmor/run.ts";
import type { ThreatLookup } from "../../../src/threat/lookup.ts";
import { lookupOf } from "../findings/builders.ts";
import { testPins } from "../install/test-pins.ts";
import { makeSandbox, type Sandbox, writeTree } from "../source/sandbox.ts";

export const IDS = {
  repo: "6acab32a-9a1c-4f01-b754-62db46c29f61",
  scan: "aea969c0-9533-454e-807d-d124fe97399d",
  next: "b0f8c3d2-6a4e-4c1b-9f2d-3e5a7b9c1d2e",
} as const;

const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

// Random every run and never committed: a planted value no excerpt may ever hold
export function fakeToken(): string {
  let out = "ghp_";
  for (let i = 0; i < 36; i++) out += ALNUM.charAt(randomInt(ALNUM.length));
  return out;
}

const TOKEN = /ghp_[A-Za-z0-9]{36}/;

// Stands in for Betterleaks stdin: every line holding a token-shaped value is flagged
export async function fakeRedact(text: string): Promise<Redaction> {
  const lines = text.split("\n");
  const marks = lines.flatMap((line, i) =>
    TOKEN.test(line) ? [{ startLine: i + 1, endLine: i + 1, ruleId: "github-pat" }] : [],
  );
  const redacted = redactLines(text, marks);
  return redacted === null
    ? { ok: false, reason: "failed", message: "fake failure" }
    : { ok: true, text: redacted, redactedLines: marks.length };
}

export type Workspace = Sandbox & { project: string; dataDir: string };

export async function workspace(files: Record<string, string>): Promise<Workspace> {
  const box = await makeSandbox();
  const project = path.join(box.dir, "project");
  const dataDir = path.join(box.dir, "data");
  await mkdir(project, { recursive: true });
  await mkdir(dataDir, { recursive: true });
  await writeTree(project, files);
  return { ...box, project, dataDir };
}

type Answer<Req, Res> = Res | ((req: Req) => Promise<Res>);

export type FakeLanes = {
  osv?: Answer<OsvLaneRequest, OsvLaneResult>;
  tree?: Answer<WorkingTreeRequest, BetterleaksLane>;
  history?: Answer<HistoryRequest, BetterleaksLane>;
  zizmor?: Answer<ZizmorRequest, ZizmorLane>;
  redact?: (text: string, req: BetterleaksRequest) => Promise<Redaction>;
};

export type Calls = {
  osv: OsvLaneRequest[];
  tree: WorkingTreeRequest[];
  history: HistoryRequest[];
  zizmor: ZizmorRequest[];
  redact: string[];
  // Lane starts and ends, in the order they happened
  order: string[];
};

const answer = async <Req, Res>(a: Answer<Req, Res>, req: Req): Promise<Res> =>
  typeof a === "function" ? (a as (r: Req) => Promise<Res>)(req) : a;

export const done = (
  findings: ReportedFinding[] = [],
): Extract<BetterleaksLane, { state: "done" }> => ({
  state: "done",
  findings,
  commitDates: {},
  notes: [],
});

export const osvDone = (
  findings: ReportedFinding[] = [],
): Extract<OsvLaneResult, { state: "done" }> => ({
  state: "done",
  findings,
  advisories: {},
  ranges: {},
  notParsed: [],
  partial: false,
  notes: [],
});

export function hitOf(finding: ReportedFinding): ZizmorHit {
  if (finding.kind !== "workflow") throw new Error("a zizmor hit needs a workflow finding");
  const line = finding.location.line ?? 1;
  const spans = [{ line, endLine: finding.location.endLine ?? line }];
  return { finding: finding as WorkflowFinding, spans, docsUrl: null };
}

export const zizmorDone = (findings: ReportedFinding[] = []): ZizmorLane => ({
  state: "done",
  hits: findings.map(hitOf),
  highest: null,
  notParsed: { paths: [], unnamed: 0 },
  dropped: 0,
});

export function fakeScanners(lanes: FakeLanes = {}): { scanners: ScanScanners; calls: Calls } {
  const calls: Calls = { osv: [], tree: [], history: [], zizmor: [], redact: [], order: [] };
  const timed = async <Req, Res>(name: string, list: Req[], a: Answer<Req, Res>, req: Req) => {
    list.push(req);
    calls.order.push(`${name}:start`);
    const result = await answer(a, req);
    calls.order.push(`${name}:end`);
    return result;
  };
  return {
    calls,
    scanners: {
      osv: (req) => timed("osv", calls.osv, lanes.osv ?? osvDone(), req),
      betterleaksTree: (req) => timed("betterleaks", calls.tree, lanes.tree ?? done(), req),
      betterleaksHistory: (req) =>
        timed("betterleaks-history", calls.history, lanes.history ?? done(), req),
      zizmor: (req) => timed("zizmor", calls.zizmor, lanes.zizmor ?? zizmorDone(), req),
      redact: async (text, req) => {
        calls.redact.push(text);
        return (lanes.redact ?? fakeRedact)(text, req);
      },
    },
  };
}

// A lane that runs until the scan is cancelled
export function untilAborted<Res>(cancelled: Res) {
  return (req: { signal?: AbortSignal | undefined }) =>
    new Promise<Res>((resolve) => {
      if (req.signal?.aborted) resolve(cancelled);
      req.signal?.addEventListener("abort", () => resolve(cancelled), { once: true });
    });
}

export type Harness = { deps: ScanDeps; events: PipelineEvent[] };

export function scanDeps(
  ws: Workspace,
  scanners: ScanScanners,
  extra: Partial<ScanDeps> & { lookup?: ThreatLookup } = {},
): Harness {
  const events: PipelineEvent[] = [];
  const { lookup, ...rest } = extra;
  let clock = Date.parse("2026-11-21T08:00:00Z");
  const deps: ScanDeps = {
    pins: testPins({}),
    platform: "linux-x64",
    scannersDir: path.join(ws.dataDir, "cache", "scanners"),
    osvCacheDir: path.join(ws.dataDir, "cache", "osv"),
    tmpRoot: ws.tmpRoot,
    dataDir: ws.dataDir,
    localRoots: null,
    git: null,
    threat: {
      refreshForScan: async () => undefined,
      lookup: () => lookup ?? lookupOf(null),
      scanData: () => ({ kev: null, epss: null }),
    },
    github: null,
    osvFetch: async () => {
      throw new Error("no OSV lookups in this test");
    },
    githubFetch: async () => {
      throw new Error("no GitHub lookups in this test");
    },
    now: () => {
      clock += 1000;
      return clock;
    },
    emit: (event) => events.push(event),
    scanners,
    ...rest,
  };
  return { deps, events };
}

export function localRequest(ws: Workspace, extra: Partial<ScanRequest> = {}): ScanRequest {
  return {
    scanId: IDS.scan,
    repoId: IDS.repo,
    trigger: "user",
    history: false,
    source: { kind: "local", label: "project", path: ws.project },
    previous: null,
    osv: { mode: "online", lastDownloadAt: null },
    ...extra,
  };
}
