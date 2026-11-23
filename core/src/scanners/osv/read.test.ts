import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  capturedRun,
  type Flavour,
  SCAN_ROOT,
  SCANNER,
} from "../../../test/fixtures/osv/captured.ts";
import { advisoryRecord } from "../../api/finding-detail.ts";
import { fingerprintOf } from "../../findings/fingerprint.ts";
import { reportedFinding } from "../../findings/schema.ts";
import { readRun } from "./lane.ts";

const PLATFORM: Record<Flavour, NodeJS.Platform> = { posix: "linux", win32: "win32" };

async function read(name: string, flavour: Flavour = "posix") {
  return readRun(await capturedRun(name, flavour), SCAN_ROOT[flavour], PLATFORM[flavour], SCANNER);
}

async function done(name: string, flavour: Flavour = "posix") {
  const result = await read(name, flavour);
  assert.equal(result.state, "done", name);
  if (result.state !== "done") throw new Error("unreachable");
  for (const finding of result.findings) assert.ok(reportedFinding.safeParse(finding).success);
  for (const record of Object.values(result.advisories)) {
    assert.ok(advisoryRecord.safeParse(record).success);
  }
  return result;
}

const summary = (result: Awaited<ReturnType<typeof done>>) =>
  result.findings.map((f) => [
    f.location.path,
    f.package?.name,
    f.primaryId,
    f.package?.fixedVersions,
  ]);

describe("captured from OSV-Scanner v2.7.1", () => {
  test("pnpm: four lodash groups and one minimist, with CVSS and fixes above the version", async () => {
    const result = await done("pnpm");
    assert.deepEqual(summary(result), [
      ["pnpm/pnpm-lock.yaml", "lodash", "GHSA-29mw-wpgm-hmr9", ["4.17.21"]],
      ["pnpm/pnpm-lock.yaml", "lodash", "GHSA-35jh-r3h4-6jhm", ["4.17.21"]],
      ["pnpm/pnpm-lock.yaml", "lodash", "GHSA-r5fr-rjxr-66jc", ["4.18.0"]],
      ["pnpm/pnpm-lock.yaml", "lodash", "GHSA-xxjr-mmjv-4gpg", ["4.17.23"]],
      ["pnpm/pnpm-lock.yaml", "minimist", "GHSA-xvch-5gv4-984h", ["1.2.6"]],
    ]);
    const minimist = result.findings[4];
    assert.deepEqual(minimist?.ids, ["GHSA-xvch-5gv4-984h", "CVE-2021-44906"]);
    assert.deepEqual(minimist?.severity, { score: 9.8, label: "critical", source: "cvss" });
    assert.equal(minimist?.title, "Prototype Pollution in minimist");
    assert.deepEqual(minimist?.scanner, SCANNER);
    assert.deepEqual(minimist?.location, {
      path: "pnpm/pnpm-lock.yaml",
      line: null,
      endLine: null,
    });
    assert.deepEqual(Object.keys(result.advisories).sort(), [
      "GHSA-29mw-wpgm-hmr9",
      "GHSA-35jh-r3h4-6jhm",
      "GHSA-r5fr-rjxr-66jc",
      "GHSA-xvch-5gv4-984h",
      "GHSA-xxjr-mmjv-4gpg",
    ]);
    const record = result.advisories["GHSA-xvch-5gv4-984h"];
    assert.equal(record?.summary, "Prototype Pollution in minimist");
    assert.deepEqual(record?.aliases, ["CVE-2021-44906"]);
    assert.equal(record?.severity[0]?.type, "CVSS_V3");
    assert.match(record?.published ?? "", /^2022-/);
  });

  test("Cargo: RUSTSEC and GHSA records are one finding, keyed by the lowest record ID", async () => {
    const result = await done("cargo");
    const [smallvec] = result.findings;
    assert.equal(result.findings.length, 1);
    assert.deepEqual(smallvec?.ids, ["GHSA-43w2-9j62-hq99", "RUSTSEC-2021-0003", "CVE-2021-25900"]);
    assert.deepEqual(smallvec?.package, {
      ecosystem: "crates.io",
      name: "smallvec",
      version: "1.6.0",
      fixedVersions: ["1.6.1"],
      malicious: false,
    });
    const expected = fingerprintOf({
      kind: "package",
      ecosystem: "crates.io",
      name: "smallvec",
      version: "1.6.0",
      path: "cargo/Cargo.lock",
      primaryId: "GHSA-43w2-9j62-hq99",
    });
    assert.ok(expected.ok);
    assert.equal(smallvec?.fingerprint, expected.value);
    assert.deepEqual(Object.keys(result.advisories), ["GHSA-43w2-9j62-hq99", "RUSTSEC-2021-0003"]);
    // The target's ranges name only this package, one entry per record
    const ranges = result.ranges[smallvec?.fingerprint ?? ""];
    assert.deepEqual(
      ranges?.map((r) => [r.id, r.ranges.length]),
      [
        ["GHSA-43w2-9j62-hq99", 2],
        ["RUSTSEC-2021-0003", 1],
      ],
    );
  });

  test("Go: five groups; records with no score anywhere are Unknown", async () => {
    const result = await done("go");
    assert.equal(result.findings.length, 5);
    assert.ok(result.findings.every((f) => f.location.path === "go/go.mod"));
    const unscored = result.findings
      .filter((f) => f.severity.score === null)
      .map((f) => f.primaryId);
    assert.deepEqual(unscored, ["GO-2026-5970", "GO-2026-6629"]);
    assert.ok(
      result.findings.every((f) => f.severity.score === null || f.severity.source === "cvss"),
    );
    const text = result.findings.find((f) => f.primaryId === "GHSA-69ch-w2m2-3vjp");
    assert.deepEqual(text?.ids, ["GHSA-69ch-w2m2-3vjp", "GO-2022-1059", "CVE-2022-32149"]);
    assert.deepEqual(text?.package?.fixedVersions, ["0.3.8"]);
  });

  test("a MAL- record is malicious, scores 10.0 and keys the finding", async () => {
    const result = await done("mal");
    const [mal] = result.findings;
    assert.equal(mal?.primaryId, "MAL-2025-1");
    assert.deepEqual(mal?.ids, ["MAL-2025-1", "GHSA-r8qm-c82c-c9r7", "SNYK-JS-029TESTNPM-8601494"]);
    assert.equal(mal?.package?.malicious, true);
    assert.deepEqual(mal?.package?.fixedVersions, []);
    assert.deepEqual(mal?.severity, { score: 10, label: "critical", source: "patchit" });
    assert.equal(mal?.title, "Malicious code in 029testnpm (npm)");
  });

  test("a planted osv-scanner.toml changes nothing: every finding is still reported", async () => {
    const planted = await done("planted");
    const pnpm = await done("pnpm");
    assert.equal(planted.findings.length, 5);
    assert.deepEqual(
      planted.findings.map((f) => f.primaryId),
      pnpm.findings.map((f) => f.primaryId),
    );
    assert.ok(planted.findings.every((f) => f.location.path === "planted/pnpm-lock.yaml"));
  });

  test("exit 0 is done with no findings; exit 128 is not checked", async () => {
    const clean = await done("clean");
    assert.deepEqual([clean.findings, clean.notes, clean.partial], [[], [], false]);
    for (const name of ["empty", "vendored"]) {
      assert.deepEqual(await read(name), {
        state: "not_checked",
        reason: "no lockfiles or manifests found",
        notParsed: [],
        nothingToScan: true,
      });
    }
  });

  test("a lockfile that doesn't parse is listed, and the lane is partial", async () => {
    for (const flavour of ["posix", "win32"] as const) {
      const partial = await done("partial", flavour);
      assert.deepEqual(partial.notParsed, ["broken/pnpm-lock.yaml"]);
      assert.equal(partial.partial, true);
      assert.equal(partial.findings[0]?.location.path, "cargo/Cargo.lock");
      assert.deepEqual(await read("broken", flavour), {
        state: "not_checked",
        reason: "no lockfile or manifest could be read",
        notParsed: ["broken/pnpm-lock.yaml"],
        nothingToScan: false,
      });
    }
  });

  test("exit 127 tells a missing database, a failed download and no network apart", async () => {
    assert.deepEqual(await read("offline-missing"), {
      state: "failed",
      failure: "offline_db_missing",
      message: "offline database missing for Go, crates.io, npm",
      action: "download_offline",
      ecosystems: ["Go", "crates.io", "npm"],
    });
    const download = await read("offline-download-failed");
    assert.equal(download.state === "failed" && download.failure, "download_failed");
    assert.deepEqual(download.state === "failed" && download.ecosystems, ["crates.io"]);
    const online = await read("online-no-network");
    assert.equal(online.state === "failed" && online.failure, "network");
  });

  test("Windows paths read the same as POSIX ones", async () => {
    for (const name of ["pnpm", "cargo", "go", "mal"]) {
      assert.deepEqual((await done(name, "win32")).findings, (await done(name)).findings, name);
    }
  });
});
