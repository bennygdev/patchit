import assert from "node:assert/strict";
import { test } from "node:test";
import { type FakeRepo, repo } from "../../test/fixtures/github/fake-github.ts";
import { assertNoSecrets, harness, signedIn } from "../../test/fixtures/github/fakes.ts";
import { fakeSecret } from "../../test/fixtures/secrets.ts";
import { githubInstallation, githubRepo, MAX_GITHUB_REPOS } from "../api/github.ts";
import { apiErrorCode } from "./failures.ts";
import { API_VERSION } from "./rest.ts";

const PAT = fakeSecret("github_pat", "_11CCCCCCC0abcdefghijklmnopqrstuvwxyz");

function many(owner: string, count: number): FakeRepo[] {
  return Array.from({ length: count }, (_, index) => repo(owner, `repo-${index}`));
}

async function withApp(repos: FakeRepo[] = [repo("sam-lee", "notes")]) {
  const h = harness();
  h.github.installations = [{ id: 7, login: "sam-lee", type: "User", selection: "all", repos }];
  await signedIn(h);
  return h;
}

test("installations and their repositories are listed in the API's shapes", async () => {
  const h = harness();
  h.github.installations = [
    { id: 7, login: "sam-lee", type: "User", selection: "all", repos: [repo("sam-lee", "notes")] },
    {
      id: 9,
      login: "harbour-labs",
      type: "Organization",
      selection: "selected",
      repos: [repo("harbour-labs", "checkout"), repo("harbour-labs", ".github", false)],
    },
  ];
  await signedIn(h);
  const listed = await h.client.listRepos();
  assert.ok(listed.ok);
  assert.deepEqual(listed.installations[1], {
    id: 9,
    account: { login: "harbour-labs", type: "Organization" },
    repositorySelection: "selected",
    manageUrl: "https://github.com/settings/installations/9",
  });
  assert.deepEqual(listed.repos[2], {
    owner: "harbour-labs",
    name: ".github",
    fullName: "harbour-labs/.github",
    private: false,
    defaultBranch: "main",
    installationId: 9,
  });
  assert.equal(listed.truncated, false);
  for (const install of listed.installations)
    assert.ok(githubInstallation.safeParse(install).success);
  for (const item of listed.repos)
    assert.ok(githubRepo.safeParse({ ...item, repoId: null }).success);
  for (const request of h.github.requests) {
    assert.equal(new URL(request.url).origin, "https://api.github.com");
    assert.equal(request.headers.get("accept"), "application/vnd.github+json");
    assert.equal(request.headers.get("x-github-api-version"), API_VERSION);
    assert.equal(request.headers.get("user-agent"), "patchit/0.1.0");
    assert.match(request.headers.get("authorization") ?? "", /^Bearer ghu_/);
  }
  assertNoSecrets(listed, h.github.secrets);
});

test("pages follow GitHub's Link header, 100 at a time, and stop at 1,000", async () => {
  const h = await withApp(many("sam-lee", 1050));
  const listed = await h.client.listRepos();
  assert.ok(listed.ok);
  assert.equal(listed.repos.length, MAX_GITHUB_REPOS);
  assert.equal(listed.truncated, true);
  const pages = h.github.requests.filter((r) => r.url.includes("/repositories"));
  assert.equal(pages.length, 10);
  assert.equal(
    pages[9]?.url,
    "https://api.github.com/user/installations/7/repositories?per_page=100&page=10",
  );

  const split = harness();
  split.github.installations = [
    { id: 7, login: "sam-lee", type: "User", selection: "all", repos: many("sam-lee", 950) },
    { id: 9, login: "big-co", type: "Organization", selection: "all", repos: many("big-co", 120) },
  ];
  await signedIn(split);
  const capped = await split.client.listRepos();
  assert.ok(capped.ok);
  assert.equal(capped.repos.length, MAX_GITHUB_REPOS, "the cap holds across installations");
  assert.equal(capped.truncated, true);

  const short = await withApp(many("sam-lee", 250));
  const all = await short.client.listRepos();
  assert.ok(all.ok);
  assert.equal(all.repos.length, 250);
  assert.equal(all.truncated, false);
});

test("a Link header pointing at another host is never followed", async () => {
  const h = await withApp(many("sam-lee", 150));
  h.github.linkBase = "https://api.github.example";
  const listed = await h.client.listRepos();
  assert.ok(listed.ok);
  assert.equal(listed.repos.length, 150);
  for (const request of h.github.requests) {
    assert.equal(new URL(request.url).origin, "https://api.github.com");
  }
});

test("entries GitHub sends that patchit can't use are skipped and counted", async () => {
  const h = harness();
  h.github.installations = [
    { id: 7, login: "sam-lee", type: "User", selection: "all", repos: [repo("sam-lee", "..")] },
    { id: 8, login: "big-co", type: "Enterprise", selection: "all", repos: [] },
    {
      id: 5,
      login: "harbour-labs",
      type: "Organization",
      selection: "all",
      repos: [],
      htmlUrl: "https://github.example/settings/installations/5",
    },
  ];
  await signedIn(h);
  const listed = await h.client.listRepos();
  assert.ok(listed.ok);
  assert.deepEqual(listed.repos, []);
  assert.equal(listed.installations.length, 1);
  assert.equal(listed.skipped, 3);
});

test("a PAT lists the repositories GET /user/repos returns", async () => {
  const h = harness();
  h.github.addPat(PAT);
  h.github.patRepos = [repo("sam-lee", "notes")];
  assert.equal((await h.auth.savePat(PAT)).ok, true);
  const listed = await h.client.listRepos();
  assert.ok(listed.ok);
  assert.deepEqual(listed.installations, []);
  assert.equal(listed.repos[0]?.installationId, null);
  assert.deepEqual(
    h.github.requests.map((r) => r.url),
    ["https://api.github.com/user/repos?per_page=100&page=1"],
  );
});

test("a repository the app wasn't given is a 404, mapped to not_found", async () => {
  const h = await withApp();
  h.github.hidden = [repo("sam-lee", "secret-plans")];
  for (const result of [
    await h.client.getRepo("sam-lee", "secret-plans"),
    await h.client.resolveCommit("sam-lee", "secret-plans", null),
    await h.client.openTarball("sam-lee", "secret-plans", "main"),
  ]) {
    assert.equal(result.ok ? null : result.code, "not_found");
    assert.equal(result.ok ? null : apiErrorCode(result), "not_found");
    assertNoSecrets(result, h.github.secrets);
  }
});

test("the commit for a ref, or for the default branch when there's none", async () => {
  const h = await withApp();
  const head = await h.client.resolveCommit("sam-lee", "notes", null);
  assert.deepEqual(head, {
    ok: true,
    sha: "4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a090",
    ref: "main",
  });
  const branch = await h.client.resolveCommit("sam-lee", "notes", "heads/feature/x-1.2");
  assert.equal(branch.ok, true);
  const urls = h.github.requests.map((r) => r.url);
  assert.deepEqual(urls, [
    "https://api.github.com/repos/sam-lee/notes",
    "https://api.github.com/repos/sam-lee/notes/commits/main",
    "https://api.github.com/repos/sam-lee/notes/commits/heads/feature/x-1.2",
  ]);
  assert.equal(h.github.requests[1]?.headers.get("accept"), "application/vnd.github.sha");
  const missing = await h.client.resolveCommit("sam-lee", "notes", "missing");
  assert.equal(missing.ok ? null : missing.code, "not_found");
});

test("a revoked PAT is a 401, mapped to invalid_token", async () => {
  const h = harness();
  h.github.addPat(PAT);
  await h.auth.savePat(PAT);
  h.github.revoke(PAT);
  const user = await h.client.getUser();
  assert.equal(user.ok ? null : user.code, "token_rejected");
  assert.equal(user.ok ? null : apiErrorCode(user), "invalid_token");
  assertNoSecrets(user, [PAT]);
});

test("a 403 with GitHub's rate-limit headers says when to try again", async () => {
  const h = await withApp();
  h.github.rateLimitedUntil = h.clock.ms + 20 * 60 * 1000;
  const listed = await h.client.listRepos();
  assert.equal(listed.ok ? null : listed.code, "rate_limited");
  assert.equal(
    listed.ok ? null : listed.retryAt,
    new Date(h.github.rateLimitedUntil).toISOString(),
  );
  assert.equal(listed.ok ? null : apiErrorCode(listed), "upstream_error");
});

test("with no token, listing is not_connected", async () => {
  const h = harness();
  const listed = await h.client.listRepos();
  assert.equal(listed.ok ? null : apiErrorCode(listed), "github_not_connected");
  assert.equal(h.github.requests.length, 0);
});

const HOSTILE_OWNERS = [
  "",
  "../x",
  "a/b",
  "a%2fb",
  "a?b",
  "a#b",
  "-lead",
  "a b",
  "a\nb",
  "ｓam",
  "x".repeat(40),
];
const HOSTILE_REPOS = [".", "..", "a/b", "%2e%2e", "a?b", "a#b", "a\\b", "a b", "x".repeat(101)];
const HOSTILE_REFS = [
  "",
  "..",
  "a/../b",
  "/abs",
  "a//b",
  "a/",
  ".hidden",
  "x.lock",
  "end.",
  "a?b",
  "a#b",
  "a%2fb",
  "a b",
  "a\u0000b",
  "@{-1}",
  "a~1",
  "a^",
  "a:b",
  "a\\b",
  `${String.fromCodePoint(0x202e)}main`,
  "x".repeat(256),
];

test("hostile owner, repository and ref values are refused before any request", async () => {
  const h = await withApp();
  const before = h.github.requests.length;
  const results = [
    ...HOSTILE_OWNERS.map((owner) => h.client.getRepo(owner, "notes")),
    ...HOSTILE_OWNERS.map((owner) => h.client.openTarball(owner, "notes", "main")),
    ...HOSTILE_REPOS.map((name) => h.client.getRepo("sam-lee", name)),
    ...HOSTILE_REPOS.map((name) => h.client.resolveCommit("sam-lee", name, "main")),
    ...HOSTILE_REFS.map((ref) => h.client.resolveCommit("sam-lee", "notes", ref)),
    ...HOSTILE_REFS.map((ref) => h.client.openTarball("sam-lee", "notes", ref)),
  ];
  for (const result of await Promise.all(results)) {
    assert.equal(result.ok ? null : result.code, "invalid_name");
    assert.equal(result.ok ? null : apiErrorCode(result), "invalid_request");
  }
  assert.equal(h.github.requests.length, before);
});
