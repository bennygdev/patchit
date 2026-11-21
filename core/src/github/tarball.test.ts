import assert from "node:assert/strict";
import { test } from "node:test";
import { repo } from "../../test/fixtures/github/fake-github.ts";
import { assertNoSecrets, harness, signedIn } from "../../test/fixtures/github/fakes.ts";

const SHA = "4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a090";

async function withRepo() {
  const h = harness();
  h.github.installations = [
    { id: 7, login: "sam-lee", type: "User", selection: "all", repos: [repo("sam-lee", "notes")] },
  ];
  const tokens = await signedIn(h);
  return { h, tokens };
}

test("the tarball redirect reaches codeload without the token, and only the body comes back", async () => {
  const { h, tokens } = await withRepo();
  const result = await h.client.openTarball("sam-lee", "notes", SHA);
  assert.ok(result.ok);
  assert.deepEqual(Object.keys(result).sort(), ["body", "ok"]);
  const text = await new Response(result.body).text();
  assert.equal(text, `fake tarball of /sam-lee/notes/legacy.tar.gz/${SHA}`);

  const [api, codeload, ...rest] = h.github.requests;
  assert.equal(rest.length, 0);
  assert.equal(api?.url, `https://api.github.com/repos/sam-lee/notes/tarball/${SHA}`);
  assert.equal(api?.headers.get("authorization"), `Bearer ${tokens.access}`);
  assert.equal(new URL(codeload?.url ?? "").origin, "https://codeload.github.com");
  // DESIGN.md §6.1: no Authorization, and no GitHub API header, on the codeload hop
  assert.deepEqual([...(codeload?.headers.keys() ?? [])].sort(), ["accept", "user-agent"]);
  assertNoSecrets(result, h.github.secrets);
});

test("every download asks for a new link, so the 5-minute link is never kept", async () => {
  const { h } = await withRepo();
  const first = await h.client.openTarball("sam-lee", "notes", "main");
  assert.ok(first.ok);
  await first.body.cancel();
  h.clock.ms += 6 * 60 * 1000;
  const second = await h.client.openTarball("sam-lee", "notes", "main");
  assert.ok(second.ok);
  assert.match(await new Response(second.body).text(), /^fake tarball/);
  const links = h.github.requests.filter((r) => r.url.startsWith("https://codeload.github.com"));
  assert.equal(links.length, 2);
  assert.notEqual(links[0]?.url, links[1]?.url);
});

test("an expired link is a plain failure that never quotes the link", async () => {
  const { h } = await withRepo();
  h.github.linksExpired = true;
  const result = await h.client.openTarball("sam-lee", "notes", "main");
  assert.equal(result.ok ? null : result.code, "not_found");
  assertNoSecrets(result, h.github.secrets);
});

test("a tarball redirect that leaves GitHub is refused, and the link isn't repeated", async () => {
  const { h } = await withRepo();
  h.github.tarballLocation = (link) =>
    link.replace("codeload.github.com", "codeload.github.example");
  const result = await h.client.openTarball("sam-lee", "notes", "main");
  assert.equal(result.ok ? null : result.code, "upstream");
  assert.equal(h.github.requests.length, 1, "the foreign host is never contacted");
  assertNoSecrets(result, h.github.secrets);
});

test("a tarball for a revoked app token refreshes, then retries", async () => {
  const { h, tokens } = await withRepo();
  h.github.revoke(tokens.access);
  const result = await h.client.openTarball("sam-lee", "notes", "main");
  assert.ok(result.ok);
  await result.body.cancel();
  const codeload = h.github.requests.find((r) => r.url.startsWith("https://codeload.github.com"));
  assert.equal(codeload?.headers.get("authorization"), null);
});
