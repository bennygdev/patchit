import { pkg, stored } from "../findings/builders.ts";
import { fakeDeps, type Parts, scanOf, semverAdvisory, targetsFor } from "./scenarios.ts";

// An npm unit like the cross-agent test's: a Cyrillic folder, and a target OSV moves on
export async function npmMovedParts(): Promise<Parts> {
  const odd = `servic${String.fromCodePoint(0x0435)}s/api/package-lock.json`;
  const common = { name: "lodash", version: "4.17.20" };
  const command = { recordIds: ["GHSA-35jh-r3h4-6jhm"], aliases: ["CVE-2026-1001"], cvss: 7.2 };
  const imports = { recordIds: ["GHSA-r5fr-rjxr-66jc"], aliases: ["CVE-2026-1004"], cvss: 8.1 };
  const fixed = { fixedVersions: ["4.17.21", "4.18.0"] };
  const findings = [
    stored({
      ...pkg({ ...common, ...imports, ...fixed, path: "package-lock.json" }),
      title: "Code injection through template imports",
    }),
    stored({
      ...pkg({ ...common, ...imports, ...fixed, path: odd }),
      title: "Code injection through template imports",
    }),
    stored({
      ...pkg({ ...common, ...command, ...fixed, path: "package-lock.json" }),
      title: "Command injection in lodash",
    }),
    stored({
      ...pkg({ ...common, ...command, ...fixed, path: odd }),
      title: "Command injection in lodash",
    }),
  ];
  const osv = [
    semverAdvisory("GHSA-35jh-r3h4-6jhm", "lodash", "npm", [
      { introduced: "0" },
      { fixed: "4.17.21" },
    ]),
    semverAdvisory("GHSA-r5fr-rjxr-66jc", "lodash", "npm", [
      { introduced: "4.0.0" },
      { fixed: "4.18.0" },
    ]),
  ];
  // OSV's record on 4.18.0, as /v1/query sends it: affected from 4.17.23, fixed in 4.18.1
  const onTarget = semverAdvisory("GHSA-f23m-r3pf-42rh", "lodash", "npm", [
    { introduced: "4.17.23" },
    { fixed: "4.18.1" },
  ]);
  const targets = await targetsFor(findings, osv, fakeDeps({ "lodash@4.18.0": [onTarget] }));
  const advisories = {
    "GHSA-35jh-r3h4-6jhm": {
      id: "GHSA-35jh-r3h4-6jhm",
      summary: "Command injection in lodash",
      details:
        "Versions of lodash before 4.17.21 are vulnerable to command injection through the template function.",
    },
    "GHSA-r5fr-rjxr-66jc": {
      id: "GHSA-r5fr-rjxr-66jc",
      summary: "Code injection through template imports",
      details: "The template function doesn't check the key names of its imports option.",
    },
  };
  const threat = { kev: {}, epss: { "CVE-2026-1001": 0.2, "CVE-2026-1004": 0.03 } };
  const scan = scanOf({ advisories, targets, source: { kind: "local", label: "orders-api" } });
  return { findings, scan, threat };
}
