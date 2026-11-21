import assert from "node:assert/strict";
import { test } from "node:test";
import { href, parseHash, type Route, sectionOf } from "./nav.ts";

const repoId = "6acab32a-9a1c-4f01-b754-62db46c29f61";
const fingerprint = "02793f88d0b30b6d4252efb3e6af2ace7281280658c7a46f54d46f51b2c75e72";

test("every route survives a round trip through the hash", () => {
  const routes: Route[] = [
    { name: "repos" },
    { name: "welcome" },
    { name: "github" },
    { name: "scans" },
    { name: "settings" },
    { name: "scan", scanId: repoId },
    { name: "findings", repoId, fingerprint: null },
    { name: "findings", repoId, fingerprint },
    { name: "upload", repoId },
  ];
  for (const route of routes) assert.deepEqual(parseHash(href(route)), route);
});

test("anything else goes to the repositories list", () => {
  assert.deepEqual(parseHash("#/repos/not-a-uuid"), { name: "repos" });
  assert.deepEqual(parseHash(`#/repos/${repoId}/findings/abc`), { name: "repos" });
  assert.deepEqual(parseHash("#/settings/extra"), { name: "repos" });
  assert.deepEqual(parseHash(""), { name: "repos" });
});

test("routes map to the sidebar's three sections", () => {
  assert.equal(sectionOf({ name: "scan", scanId: repoId }), "scans");
  assert.equal(sectionOf({ name: "github" }), "repos");
  assert.equal(sectionOf({ name: "settings" }), "settings");
});
