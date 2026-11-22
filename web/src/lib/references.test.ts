import assert from "node:assert/strict";
import { test } from "node:test";
import { referenceLabel } from "./references.ts";

test("advisory pages read as host and ID", () => {
  const cases: [string, string][] = [
    ["https://nvd.nist.gov/vuln/detail/CVE-2021-23337", "nvd.nist.gov · CVE-2021-23337"],
    ["https://snyk.io/vuln/SNYK-JS-LODASH-1040724", "snyk.io · SNYK-JS-LODASH-1040724"],
    ["https://www.oracle.com//security-alerts/cpujul2021.html", "oracle.com · cpujul2021"],
    ["https://access.redhat.com/errata/RHSA-2026:41941", "access.redhat.com · RHSA-2026:41941"],
    ["https://bugzilla.redhat.com/show_bug.cgi?id=2431740", "bugzilla.redhat.com · 2431740"],
    [
      "https://cert-portal.siemens.com/productcert/pdf/ssa-637483.pdf",
      "cert-portal.siemens.com · ssa-637483.pdf",
    ],
    ["https://example.org/", "example.org"],
  ];
  for (const [url, label] of cases) assert.equal(referenceLabel(url), label, url);
});

test("GitHub links name the repository and the commit, pull, issue or file", () => {
  const sha = "3469357cff396a26c363f8c1b5a91dde28ba4b1c";
  const gh = "https://github.com";
  const cases: [string, string][] = [
    [`${gh}/lodash/lodash/commit/${sha}`, "github.com · lodash/lodash commit 3469357"],
    [`${gh}/lodash/lodash/pull/5065`, "github.com · lodash/lodash pull 5065"],
    [`${gh}/lodash/lodash/pull/5065/commits/${sha}`, "github.com · lodash/lodash commit 3469357"],
    [`${gh}/minimistjs/minimist/issues/11`, "github.com · minimistjs/minimist issue 11"],
    [`${gh}/lodash/lodash`, "github.com · lodash/lodash"],
    [`${gh}/advisories/GHSA-35jh-r3h4-6jhm`, "github.com · GHSA-35jh-r3h4-6jhm"],
    [`${gh}/lodash/lodash/blob/npm/trimEnd.js%23L8`, "github.com · lodash/lodash trimEnd.js#L8"],
    [`${gh}/lodash/lodash/blob/${sha}/lodash.js#L14851`, "github.com · lodash/lodash lodash.js"],
  ];
  for (const [url, label] of cases) assert.equal(referenceLabel(url), label, url);
});

test("odd references stay readable and short", () => {
  assert.equal(referenceLabel("not a url"), "not a url");
  assert.equal(referenceLabel("http://example.org/a/%E0%A4%A"), "example.org · %E0%A4%A");
  const long = referenceLabel(`https://example.org/${"a".repeat(100)}`);
  assert.equal(long, `example.org · ${"a".repeat(59)}…`);
});
