import type { KeyName } from "@patchit/core/api/common";
import type { ReportedFinding } from "@patchit/core/findings/schema";
import type { KeyBackend } from "@patchit/core/keys/backend";
import type { ScanScanners } from "@patchit/core/scan/types";
import { type Redaction, redactLines } from "@patchit/core/scanners/betterleaks/redact";
import type { Pins } from "@patchit/core/scanners/install/pins";
import { TOOL_NAMES } from "@patchit/core/scanners/install/pins";
import type { WorkflowFinding, ZizmorHit } from "@patchit/core/scanners/zizmor/findings";
import { createLookup, type ThreatLookup } from "@patchit/core/threat/lookup";
import type { ThreatData } from "@patchit/core/threat/threat-data";
import type { ScannerService } from "../../../src/services/scanners.ts";

// Stands in for the OS keychain
export function fakeKeychain(): KeyBackend & { entries: Map<KeyName, string> } {
  const entries = new Map<KeyName, string>();
  return {
    source: "keychain",
    maxValueUnits: null,
    entries,
    read: async (name) => ({ ok: true, value: entries.get(name) ?? null }),
    write: async (name, value) => {
      entries.set(name, value);
      return { ok: true };
    },
    remove: async (name) => {
      entries.delete(name);
      return { ok: true };
    },
  };
}

export type FakeThreat = ThreatData & { refreshes: number; table: { lookup: ThreatLookup } };

export function fakeThreat(): FakeThreat {
  const table = { lookup: createLookup(null, null) };
  const missing = { state: "missing" as const, fetchedAt: null, ageMs: null, error: null };
  const fake: FakeThreat = {
    refreshes: 0,
    table,
    load: async () => undefined,
    refresh: async () => {
      fake.refreshes++;
      return { kev: "fresh", epss: "fresh" };
    },
    refreshForScan: async () => undefined,
    lookup: () => table.lookup,
    status: () => ({
      kev: { ...missing, catalogVersion: null },
      epss: { ...missing, scoreDate: null, modelVersion: null },
    }),
    scanData: () => ({ kev: null, epss: null }),
    corruptFiles: () => [],
  };
  return fake;
}

export type FakeScannerService = ScannerService & { installs: boolean[]; ensured: number };

export function fakeScannerService(
  pins: Pins,
  scannersDir: string,
  installable: boolean,
): FakeScannerService {
  const fake: FakeScannerService = {
    pins,
    platform: "linux-x64",
    scannersDir,
    installable,
    installs: [],
    ensured: 0,
    doctor: async () => ({
      platform: "linux-x64",
      scanners: TOOL_NAMES.map((tool) => ({
        tool,
        version: pins.tools[tool].version,
        state: "ok" as const,
        message: null,
      })),
    }),
    ensureInstalled: async () => {
      fake.ensured++;
    },
    install: (reinstall) => {
      fake.installs.push(reinstall);
      return true;
    },
    settled: async () => undefined,
  };
  return fake;
}

// Every line holding a token-shaped value is flagged, like Betterleaks on stdin
export async function fakeRedact(text: string): Promise<Redaction> {
  const lines = text.split("\n");
  const marks = lines.flatMap((line, i) =>
    /ghp_[A-Za-z0-9]{36}/.test(line)
      ? [{ startLine: i + 1, endLine: i + 1, ruleId: "github-pat" }]
      : [],
  );
  const redacted = redactLines(text, marks);
  return redacted === null
    ? { ok: false, reason: "failed", message: "fake failure" }
    : { ok: true, text: redacted, redactedLines: marks.length };
}

export type Lanes = {
  osv: ReportedFinding[];
  tree: ReportedFinding[];
  zizmor: ReportedFinding[];
  // While set, the OSV lane waits for it (or for the scan to be cancelled)
  hold: Promise<void> | null;
};

function hitOf(finding: ReportedFinding): ZizmorHit {
  const line = finding.location.line ?? 1;
  return {
    finding: finding as WorkflowFinding,
    spans: [{ line, endLine: finding.location.endLine ?? line }],
    docsUrl: null,
  };
}

const until = (hold: Promise<void> | null, signal: AbortSignal | undefined) =>
  new Promise<boolean>((resolve) => {
    if (signal?.aborted) return resolve(false);
    signal?.addEventListener("abort", () => resolve(false), { once: true });
    if (hold === null) resolve(true);
    else void hold.then(() => resolve(true));
  });

// The scanners as the pipeline calls them, answering with what the test put in `lanes`
export function fakeScanners(lanes: Lanes): ScanScanners {
  return {
    osv: async (req) => {
      if (!(await until(lanes.hold, req.signal))) return { state: "cancelled" };
      const findings = lanes.osv;
      return {
        state: "done",
        findings,
        advisories: {},
        ranges: {},
        notParsed: [],
        partial: false,
        notes: [],
      };
    },
    betterleaksTree: async () => ({
      state: "done",
      findings: lanes.tree,
      commitDates: {},
      notes: [],
    }),
    betterleaksHistory: async () => ({ state: "done", findings: [], commitDates: {}, notes: [] }),
    zizmor: async () => ({
      state: "done",
      hits: lanes.zizmor.map(hitOf),
      highest: null,
      notParsed: { paths: [], unnamed: 0 },
      dropped: 0,
    }),
    redact: (text) => fakeRedact(text),
  };
}
