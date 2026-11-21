import assert from "node:assert/strict";
import { test } from "node:test";
import { appInfo, launchQuery } from "./app.ts";

const valid = {
  version: "0.1.0",
  mode: "docker",
  platform: "linux-x64",
  localRoots: ["/src"],
  features: { githubApp: true, keychain: false, history: true },
};

test("app info parses, and refuses unknown fields", () => {
  assert.equal(appInfo.safeParse(valid).success, true);
  assert.equal(appInfo.safeParse({ ...valid, token: "x" }).success, false);
  const features = { ...valid.features, telemetry: false };
  assert.equal(appInfo.safeParse({ ...valid, features }).success, false);
});

test("the mode is npx or docker", () => {
  assert.equal(appInfo.safeParse({ ...valid, mode: "lan" }).success, false);
});

test("the launch token is 32 bytes of base64url", () => {
  assert.equal(launchQuery.safeParse({ token: "A".repeat(43) }).success, true);
  assert.equal(launchQuery.safeParse({ token: "A".repeat(42) }).success, false);
  assert.equal(launchQuery.safeParse({ token: `${"A".repeat(42)}=` }).success, false);
});
