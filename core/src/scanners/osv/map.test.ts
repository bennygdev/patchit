import assert from "node:assert/strict";
import { test } from "node:test";
import { ranWith, SCANNER } from "../../../test/fixtures/osv/captured.ts";
import { TITLE_MAX } from "../../api/findings.ts";
import { ADVISORY_CAPS } from "./advisories.ts";
import { readRun } from "./lane.ts";
import { MAX_ADVISORIES, mapReport } from "./map.ts";
import { osvReport } from "./report-schema.ts";

const ctx = { scanRoot: "/scan-root", platform: "linux" as const, scanner: SCANNER };

const vuln = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  summary: `Problem ${id}`,
  affected: [
    {
      package: { ecosystem: "npm", name: "left-pad", purl: "pkg:npm/left-pad" },
      ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "1.3.0" }] }],
    },
    {
      package: { ecosystem: "npm", name: "other-pad" },
      ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "9.9.9" }] }],
    },
  ],
  ...extra,
});

const entry = (groups: unknown[], vulns: unknown[], pkg: Record<string, unknown> = {}) => ({
  package: { name: "left-pad", version: "1.1.0", ecosystem: "npm", ...pkg },
  groups,
  vulnerabilities: vulns,
});

const result = (path: string, packages: unknown[]) => ({
  source: { path, type: "lockfile" },
  packages,
});

const map = (results: unknown[]) => mapReport(osvReport.parse({ results }), ctx);

test("groups on one package version in one file that share an alias are one finding", () => {
  const mapped = map([
    result("/scan-root/pnpm-lock.yaml", [
      entry(
        [{ ids: ["GHSA-aaaa"], aliases: ["CVE-2026-1001"], max_severity: "5.0" }],
        [vuln("GHSA-aaaa")],
      ),
      entry(
        [{ ids: ["OSV-2026-1"], aliases: ["CVE-2026-1001"], max_severity: "8.0" }],
        [vuln("OSV-2026-1")],
      ),
    ]),
  ]);
  assert.equal(mapped.findings.length, 1);
  const [finding] = mapped.findings;
  assert.deepEqual(finding?.ids, ["GHSA-aaaa", "OSV-2026-1", "CVE-2026-1001"]);
  assert.equal(finding?.severity.score, 8);
  // Another package's fix named in the same record never leaks in
  assert.deepEqual(finding?.package?.fixedVersions, ["1.3.0"]);
  assert.deepEqual(Object.keys(mapped.advisories).sort(), ["GHSA-aaaa", "OSV-2026-1"]);
});

test("the same package in two lockfiles is two findings", () => {
  const group = [{ ids: ["GHSA-aaaa"], aliases: [] }];
  const mapped = map([
    result("/scan-root/a/pnpm-lock.yaml", [entry(group, [vuln("GHSA-aaaa")])]),
    result("/scan-root/b/pnpm-lock.yaml", [entry(group, [vuln("GHSA-aaaa")])]),
  ]);
  assert.deepEqual(
    mapped.findings.map((f) => f.location.path),
    ["a/pnpm-lock.yaml", "b/pnpm-lock.yaml"],
  );
  assert.notEqual(mapped.findings[0]?.fingerprint, mapped.findings[1]?.fingerprint);
  assert.equal(Object.keys(mapped.advisories).length, 1);
});

test("results outside the scan root are dropped with a note, never relocated", () => {
  const group = [{ ids: ["GHSA-aaaa"] }];
  const mapped = map([
    result("/etc/pnpm-lock.yaml", [entry(group, [])]),
    result("/scan-root/../outside/pnpm-lock.yaml", [entry(group, [])]),
    result("relative/pnpm-lock.yaml", [entry(group, [])]),
    result("/scan-root/new\nline/pnpm-lock.yaml", [entry(group, [])]),
  ]);
  assert.deepEqual(mapped.findings, []);
  assert.deepEqual(mapped.notes, [
    "Left out 2 OSV-Scanner results: the path is outside the scan root.",
    "Left out 1 OSV-Scanner result: the path wasn't absolute.",
    "Left out 1 OSV-Scanner result: the path has a control character.",
  ]);
});

test("packages without a version, with oversized fields or with no usable ID are left out", () => {
  const mapped = map([
    result("/scan-root/pnpm-lock.yaml", [
      entry([{ ids: ["GHSA-aaaa"] }], [], { version: "" }),
      entry([{ ids: ["GHSA-aaaa"] }], [], { name: "x".repeat(301) }),
      entry([{ ids: ["X".repeat(101)] }], []),
    ]),
  ]);
  assert.deepEqual(mapped.findings, []);
  assert.deepEqual(mapped.notes, [
    "Left out 1 package from OSV-Scanner: OSV-Scanner gave no version.",
    "Left out 1 package from OSV-Scanner: its ecosystem, name or version is too long to keep.",
    "Left out 1 package from OSV-Scanner: none of its advisory IDs is usable.",
  ]);
});

test("a git submodule's commit stands in for its version", () => {
  const commit = "a".repeat(40);
  const mapped = map([
    result("/scan-root/.gitmodules", [
      entry([{ ids: ["OSV-2026-2"] }], [], {
        name: "https://example.test/lib.git",
        version: undefined,
        ecosystem: "",
        commit,
      }),
    ]),
  ]);
  assert.deepEqual(mapped.findings[0]?.package?.version, commit);
  assert.deepEqual(mapped.findings[0]?.package?.ecosystem, "GIT");
});

test("titles are one line and clipped; hostile advisory text is capped, not trusted", () => {
  const long = `${"word ".repeat(100)}\n\n${"x".repeat(30_000)}`;
  const references = Array.from({ length: 80 }, (_, i) => ({
    type: "WEB",
    url: `https://example.test/${i}`,
  }));
  const mapped = map([
    result("/scan-root/pnpm-lock.yaml", [
      entry(
        [{ ids: ["GHSA-aaaa"], max_severity: "not a number" }],
        [
          vuln("GHSA-aaaa", {
            summary: `  Line one\nline\ttwo${String.fromCodePoint(0x1b)}[31m ${long}`,
            details: long,
            references: [...references, { type: "", url: "https://example.test/empty-type" }],
            aliases: ["GHSA-aaaa", "CVE-2026-1001", "Y".repeat(101)],
            published: "yesterday",
            modified: "2026-11-14T13:12:13.157756222Z",
            database_specific: { severity: "MODERATE", unexpected: { nested: true } },
            affected: "not an array",
          }),
        ],
      ),
    ]),
  ]);
  const [finding] = mapped.findings;
  assert.ok((finding?.title.length ?? 0) <= TITLE_MAX);
  assert.match(finding?.title ?? "", /^Line one line two word word/);
  assert.deepEqual(finding?.severity, { score: 4, label: "medium", source: "advisory" });
  assert.deepEqual(finding?.package?.fixedVersions, []);
  const record = mapped.advisories["GHSA-aaaa"];
  assert.equal(record?.details.length, ADVISORY_CAPS.details);
  assert.equal(record?.summary.length, ADVISORY_CAPS.summary);
  assert.equal(record?.references.length, ADVISORY_CAPS.references);
  assert.deepEqual(record?.aliases, ["CVE-2026-1001"]);
  assert.equal(record?.published, null);
  assert.equal(record?.modified, "2026-11-14T13:12:13.157756222Z");
});

test("a title never ends in half a surrogate pair", () => {
  const emoji = String.fromCodePoint(0x1f600);
  const summary = `${"a".repeat(TITLE_MAX - 1)}${emoji}`;
  const mapped = map([
    result("/scan-root/pnpm-lock.yaml", [
      entry([{ ids: ["GHSA-aaaa"] }], [vuln("GHSA-aaaa", { summary })]),
    ]),
  ]);
  assert.equal(mapped.findings[0]?.title, "a".repeat(TITLE_MAX - 1));
});

test("a group with no record text is titled by its primary ID", () => {
  const mapped = map([result("/scan-root/pnpm-lock.yaml", [entry([{ ids: ["GHSA-aaaa"] }], [])])]);
  assert.equal(mapped.findings[0]?.title, "GHSA-aaaa");
  assert.deepEqual(mapped.advisories, {});
});

test("advisory records stop at the per-scan cap, with a note", () => {
  const packages = Array.from({ length: MAX_ADVISORIES + 2 }, (_, i) =>
    entry([{ ids: [`GHSA-${i}`] }], [vuln(`GHSA-${i}`)], { name: `pkg-${i}` }),
  );
  const mapped = map([result("/scan-root/pnpm-lock.yaml", packages)]);
  assert.equal(mapped.findings.length, MAX_ADVISORIES + 2);
  assert.equal(Object.keys(mapped.advisories).length, MAX_ADVISORIES);
  assert.deepEqual(mapped.notes, [`Kept the first ${MAX_ADVISORIES} advisory records in full.`]);
});

test("output that isn't OSV-Scanner's JSON fails the lane instead of reading as clean", () => {
  const encode = (text: string) => new TextEncoder().encode(text);
  for (const stdout of ["", "not json", "{}", '{"results": [{"source": {}}]}', "[]"]) {
    const read = readRun(
      ranWith({ exitCode: 1, stdout: encode(stdout) }),
      "/scan-root",
      "linux",
      SCANNER,
    );
    assert.deepEqual(
      read,
      {
        state: "failed",
        failure: "bad_output",
        message: "OSV-Scanner's output didn't parse.",
        action: "retry",
        ecosystems: [],
      },
      stdout,
    );
  }
});

test("an advisory ID of __proto__ never becomes a key that replaces the map's prototype", () => {
  const mapped = map([
    result("/scan-root/pnpm-lock.yaml", [
      entry([{ ids: ["__proto__", "GHSA-aaaa"] }], [vuln("__proto__"), vuln("GHSA-aaaa")]),
    ]),
  ]);
  assert.equal(Object.getPrototypeOf(mapped.advisories), Object.prototype);
  assert.deepEqual(Object.keys(mapped.advisories), ["GHSA-aaaa"]);
  assert.deepEqual(mapped.findings[0]?.ids, ["GHSA-aaaa"]);
});
