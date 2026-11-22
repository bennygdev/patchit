import assert from "node:assert/strict";
import { test } from "node:test";
import { shortPath } from "./short-path.ts";

test("a Windows path keeps its drive and its last two folders", () => {
  assert.equal(
    shortPath(String.raw`C:\Users\sam\AppData\Local\Temp\scratchpad\demo-repo`),
    String.raw`C:\…\scratchpad\demo-repo`,
  );
  assert.equal(shortPath("D:\\work\\clients\\acme\\api\\"), String.raw`D:\…\acme\api`);
});

test("a UNC path keeps its server and share", () => {
  assert.equal(
    shortPath(String.raw`\\nas\code\team\backend\services\payments`),
    String.raw`\\nas\code\…\services\payments`,
  );
});

test("a POSIX path keeps its root, and a home path its tilde", () => {
  assert.equal(shortPath("/home/sam/code/clients/acme/api"), "/…/acme/api");
  assert.equal(shortPath("~/code/clients/acme/api"), "~/…/acme/api");
  assert.equal(shortPath("code/clients/acme/api"), "…/acme/api");
});

test("short paths are left whole, as typed", () => {
  for (const path of [
    String.raw`C:\code\app`,
    String.raw`C:\Users\sam\app`,
    "/srv/app",
    "/home/sam/app",
    "/",
    "C:\\",
  ]) {
    assert.equal(shortPath(path), path);
  }
});

test("a path with no separators is left whole", () => {
  assert.equal(shortPath("demo-repo"), "demo-repo");
  assert.equal(shortPath(""), "");
});
