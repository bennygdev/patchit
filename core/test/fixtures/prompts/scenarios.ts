import type { Explanation } from "../../../src/api/ai.ts";
import type { Target } from "../../../src/api/findings.ts";
import { readFindings } from "../../../src/findings/evaluate.ts";
import type { StoredFinding } from "../../../src/findings/schema.ts";
import { EMPTY_TRIAGE } from "../../../src/findings/triage.ts";
import { type PromptInput, type PromptScan, promptInputs } from "../../../src/prompts/inputs.ts";
import type { OsvTargetAdvisory } from "../../../src/prompts/ranges.ts";
import { computeTargets, type TargetDeps } from "../../../src/prompts/targets.ts";
import { lookupOf, pkg, stored, type ThreatTable } from "../findings/builders.ts";

// Scenarios for the fix prompt, built the way the pipeline and the API will build them
export const PATCHIT_VERSION = "0.1.0";
export const STARTED = "2026-11-21T03:00:00Z";
export const NOW = new Date("2026-11-21T04:00:00Z");
export const PIN_SHA = "4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a090";

export function scanOf(o: Partial<PromptScan> = {}): PromptScan {
  return {
    startedAt: STARTED,
    source: { kind: "github", label: "harbour-labs/checkout" },
    repoConfigs: [],
    advisories: {},
    excerpts: {},
    targets: {},
    ...o,
  };
}

export function inputsOf(
  findings: readonly StoredFinding[],
  scan: PromptScan,
  threat: ThreatTable | null = {},
  explanations: ReadonlyMap<string, Explanation> = new Map(),
): PromptInput[] {
  const read = readFindings({
    findings,
    previous: null,
    baseline: null,
    triage: EMPTY_TRIAGE,
    explanations: new Map(),
    lookup: lookupOf(threat),
    now: NOW,
  });
  const inputs = promptInputs(read, scan, explanations, PATCHIT_VERSION);
  return read.units.flatMap((u) => inputs.get(u.unitId) ?? []);
}

export function onlyInput(...args: Parameters<typeof inputsOf>): PromptInput {
  const [input, ...rest] = inputsOf(...args);
  if (input === undefined || rest.length > 0) throw new Error("expected exactly one unit");
  return input;
}

export type Parts = {
  findings: StoredFinding[];
  scan: PromptScan;
  threat?: ThreatTable;
  explanations?: ReadonlyMap<string, Explanation>;
};

export const inputOf = (p: Parts): PromptInput =>
  onlyInput(p.findings, p.scan, p.threat ?? {}, p.explanations ?? new Map());

export const inputsOfParts = (p: Parts): PromptInput[] =>
  inputsOf(p.findings, p.scan, p.threat ?? {}, p.explanations ?? new Map());

// Several scenarios as one scan, so their units rank against each other
export function mergeParts(all: readonly Parts[], source: PromptScan["source"]): Parts {
  const scan = scanOf({
    source,
    advisories: Object.assign({}, ...all.map((p) => p.scan.advisories)),
    excerpts: Object.assign({}, ...all.map((p) => p.scan.excerpts)),
    targets: Object.assign({}, ...all.map((p) => p.scan.targets)),
    repoConfigs: all.flatMap((p) => p.scan.repoConfigs),
  });
  const threat: ThreatTable = {
    kev: Object.assign({}, ...all.map((p) => p.threat?.kev ?? {})),
    epss: Object.assign({}, ...all.map((p) => p.threat?.epss ?? {})),
  };
  return { findings: all.flatMap((p) => p.findings), scan, threat };
}

export type FakeOsv = Readonly<Record<string, readonly { id: string }[]>>;

// OSV answers by "name@version"; GitHub answers every commit lookup with PIN_SHA
export function fakeDeps(osv: FakeOsv, o: Partial<TargetDeps> = {}): TargetDeps {
  const osvFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { package: { name: string }; version: string };
    const vulns = osv[`${body.package.name}@${body.version}`] ?? [];
    return new Response(JSON.stringify(vulns.length === 0 ? {} : { vulns }), { status: 200 });
  };
  const githubFetch: typeof fetch = async () => new Response(PIN_SHA, { status: 200 });
  return {
    osvMode: "online",
    osvFetch,
    githubFetch,
    githubToken: null,
    readLine: () => null,
    ...o,
  };
}

export const semverAdvisory = (
  id: string,
  name: string,
  ecosystem: string,
  events: readonly OsvEvent[],
): OsvTargetAdvisory => ({
  id,
  affected: [{ package: { ecosystem, name }, ranges: [{ type: "SEMVER", events: [...events] }] }],
});

type OsvEvent = Partial<Record<"introduced" | "fixed" | "last_affected" | "limit", string>>;

export async function targetsFor(
  findings: readonly StoredFinding[],
  advisories: readonly OsvTargetAdvisory[],
  deps: TargetDeps,
): Promise<Record<string, Target[]>> {
  const result = await computeTargets(findings, new Map(advisories.map((a) => [a.id, a])), deps);
  if (!result.ok) throw new Error(result.error);
  return result.targets;
}

const text = (summary: string, details: string) => ({ summary, details });

export async function maliciousParts(): Promise<Parts> {
  const f = stored({
    ...pkg({ name: "event-streamer", version: "3.3.6", recordIds: ["MAL-2026-1234"] }),
    title: "Malicious code in event-streamer (npm)",
  });
  const advisories = {
    "MAL-2026-1234": {
      id: "MAL-2026-1234",
      ...text(
        "Malicious code in event-streamer (npm)",
        "The package runs a script at install time that sends the machine's credentials to a remote host.",
      ),
    },
  };
  const targets = await targetsFor([f], [], fakeDeps({}));
  return { findings: [f], scan: scanOf({ advisories, targets }) };
}

export async function pnpmKevParts(): Promise<Parts> {
  const ids = { recordIds: ["GHSA-35jh-r3h4-6jhm"], aliases: ["CVE-2026-1001"] };
  const common = { name: "lodash", version: "4.17.20", fixedVersions: ["4.17.21"] };
  const findings = [
    stored({
      ...pkg({ ...common, ...ids, path: "pnpm-lock.yaml", cvss: 7.2 }),
      title: "Command injection in lodash",
    }),
    stored({
      ...pkg({ ...common, ...ids, path: "apps/web/pnpm-lock.yaml", cvss: 7.2 }),
      title: "Command injection in lodash",
    }),
    stored({
      ...pkg({
        ...common,
        recordIds: ["GHSA-29mw-wpgm-hmr9"],
        aliases: ["CVE-2026-1003"],
        path: "pnpm-lock.yaml",
        cvss: 5.3,
      }),
      title: "Regular expression denial of service in lodash",
    }),
  ];
  const osv = [
    semverAdvisory("GHSA-35jh-r3h4-6jhm", "lodash", "npm", [
      { introduced: "0" },
      { fixed: "4.17.21" },
    ]),
    semverAdvisory("GHSA-29mw-wpgm-hmr9", "lodash", "npm", [
      { introduced: "4.0.0" },
      { fixed: "4.17.21" },
    ]),
  ];
  const deps = fakeDeps({ "lodash@4.17.21": [{ id: "GHSA-xxjr-mmjv-4gpg" }] });
  const advisories = {
    "GHSA-35jh-r3h4-6jhm": {
      id: "GHSA-35jh-r3h4-6jhm",
      ...text(
        "Command injection in lodash",
        "Versions of lodash before 4.17.21 are vulnerable to command injection through the template function.",
      ),
    },
    "GHSA-29mw-wpgm-hmr9": {
      id: "GHSA-29mw-wpgm-hmr9",
      ...text(
        "Regular expression denial of service in lodash",
        "The toNumber, trim and trimEnd functions take quadratic time on crafted input.",
      ),
    },
  };
  const threat: ThreatTable = {
    kev: { "CVE-2026-1001": { dateAdded: "2026-03-20", ransomware: false } },
    epss: { "CVE-2026-1001": 0.41, "CVE-2026-1003": 0.004 },
  };
  const targets = await targetsFor(findings, osv, deps);
  return { findings, scan: scanOf({ advisories, targets }), threat };
}

export async function cargoKevParts(): Promise<Parts> {
  const f = stored({
    ...pkg({
      ecosystem: "crates.io",
      name: "smallvec",
      version: "0.6.10",
      path: "Cargo.lock",
      recordIds: ["RUSTSEC-2026-0001"],
      aliases: ["CVE-2026-1002"],
      fixedVersions: ["0.6.14", "1.6.1"],
      cvss: 9.8,
    }),
    title: "Buffer overflow in SmallVec::insert_many",
  });
  const osv = [
    semverAdvisory("RUSTSEC-2026-0001", "smallvec", "crates.io", [
      { introduced: "0.6.3" },
      { fixed: "0.6.14" },
      { introduced: "1.0.0" },
      { fixed: "1.6.1" },
    ]),
  ];
  const advisories = {
    "RUSTSEC-2026-0001": {
      id: "RUSTSEC-2026-0001",
      ...text(
        "Buffer overflow in SmallVec::insert_many",
        "A bug in insert_many can write past the end of the buffer when the iterator lies about its length.",
      ),
    },
  };
  const threat: ThreatTable = {
    kev: { "CVE-2026-1002": { dateAdded: "2026-11-19", ransomware: false } },
    epss: { "CVE-2026-1002": 0.12 },
  };
  const targets = await targetsFor([f], osv, fakeDeps({}, { osvMode: "offline" }));
  const scan = scanOf({ advisories, targets, source: { kind: "local", label: "harbour-api" } });
  return { findings: [f], scan, threat };
}

export async function pypiParts(): Promise<Parts> {
  const common = {
    ecosystem: "PyPI",
    name: "requests",
    version: "2.19.0",
    path: "requirements.txt",
  };
  const findings = [
    stored({
      ...pkg({
        ...common,
        recordIds: ["PYSEC-2026-11"],
        aliases: ["CVE-2026-1011"],
        fixedVersions: ["2.20.0"],
        cvss: 7.5,
      }),
      title: "Credentials sent to a redirected host",
    }),
    stored({
      ...pkg({
        ...common,
        recordIds: ["GHSA-j8r2-6x86-q33q"],
        aliases: ["CVE-2026-1012"],
        fixedVersions: ["2.31.0"],
        cvss: 6.1,
      }),
      title: "Proxy-Authorization header leaked on redirect",
    }),
  ];
  const ecosystemAdvisory = (id: string, fixed: string): OsvTargetAdvisory => ({
    id,
    affected: [
      {
        package: { ecosystem: "PyPI", name: "requests" },
        ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }, { fixed }] }],
      },
    ],
  });
  const osv = [
    ecosystemAdvisory("PYSEC-2026-11", "2.20.0"),
    ecosystemAdvisory("GHSA-j8r2-6x86-q33q", "2.31.0"),
  ];
  const advisories = {
    "PYSEC-2026-11": {
      id: "PYSEC-2026-11",
      ...text(
        "Credentials sent to a redirected host",
        "Authorization headers follow an HTTPS to HTTP redirect.",
      ),
    },
    "GHSA-j8r2-6x86-q33q": {
      id: "GHSA-j8r2-6x86-q33q",
      ...text(
        "Proxy-Authorization header leaked on redirect",
        "The header is kept when a redirect changes host.",
      ),
    },
  };
  const targets = await targetsFor(findings, osv, fakeDeps({}));
  const scan = scanOf({ advisories, targets, source: { kind: "local", label: "harbour-scripts" } });
  return {
    findings,
    scan,
    threat: {
      epss: { "CVE-2026-1011": 0.02, "CVE-2026-1012": 0.01 },
    },
  };
}
