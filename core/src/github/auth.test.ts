import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIENT_ID, repo } from "../../test/fixtures/github/fake-github.ts";
import { assertNoSecrets, harness, START, signedIn } from "../../test/fixtures/github/fakes.ts";
import { fakeSecret } from "../../test/fixtures/secrets.ts";
import { REFRESH_MARGIN_MS } from "./auth.ts";
import { apiErrorCode } from "./failures.ts";
import { parseStoredToken } from "./token.ts";

const HOUR = 3600 * 1000;
const ACCESS_LIFE = 8 * HOUR;
const badRefresh = () =>
  new Response(JSON.stringify({ error: "bad_refresh_token" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

function oauthCalls(h: ReturnType<typeof harness>) {
  return h.github.requests.filter((r) => r.url === "https://github.com/login/oauth/access_token");
}

test("a token with more than 5 minutes left is used as it is", async () => {
  const h = harness();
  const { access } = await signedIn(h);
  h.clock.ms = START + ACCESS_LIFE - REFRESH_MARGIN_MS - 1000;
  const token = await h.auth.accessToken();
  assert.deepEqual(token, { ok: true, token: access, kind: "app" });
  assert.equal(oauthCalls(h).length, 0);
});

test("under 5 minutes left, the token refreshes with the client ID and no secret", async () => {
  const h = harness();
  const old = await signedIn(h);
  h.clock.ms = START + ACCESS_LIFE - 4 * 60 * 1000;
  const token = await h.auth.accessToken();
  assert.ok(token.ok);
  assert.notEqual(token.token, old.access);
  const [call] = oauthCalls(h);
  const form = new URLSearchParams(call?.body);
  assert.deepEqual([...form.keys()].sort(), ["client_id", "grant_type", "refresh_token"]);
  assert.equal(form.get("client_id"), CLIENT_ID);
  assert.equal(form.get("grant_type"), "refresh_token");
  const stored = parseStoredToken(h.store.value ?? "");
  assert.equal(stored?.accessToken, token.token);
  assert.notEqual(stored?.refreshToken, old.refresh, "the new refresh token replaces the old");
  assert.equal(stored?.accessExpiresAt, new Date(h.clock.ms + ACCESS_LIFE).toISOString());
});

test("callers at the same moment share one refresh, since refresh tokens work once", async () => {
  const h = harness();
  await signedIn(h);
  h.clock.ms = START + ACCESS_LIFE - 60 * 1000;
  const tokens = await Promise.all([
    h.auth.accessToken(),
    h.auth.accessToken(),
    h.client.getUser(),
  ]);
  assert.equal(oauthCalls(h).length, 1);
  assert.ok(tokens[0].ok && tokens[1].ok && tokens[2].ok);
  assert.equal(tokens[0].ok && tokens[1].ok && tokens[0].token === tokens[1].token, true);
});

test("a refresh GitHub refuses signs out and forgets the dead token", async () => {
  const h = harness();
  await signedIn(h);
  h.github.refreshReply = badRefresh;
  h.clock.ms = START + ACCESS_LIFE + 1000;
  const token = await h.auth.accessToken();
  assert.equal(token.ok ? null : token.code, "sign_in_again");
  assert.equal(token.ok ? null : apiErrorCode(token), "github_not_connected");
  assert.equal(h.store.value, null);
  assert.equal((await h.auth.connection()).connected, false);
  assertNoSecrets(token, h.github.secrets);
});

test("an expired refresh token is signed out without asking GitHub", async () => {
  const h = harness();
  await signedIn(h);
  h.clock.ms = START + 15897600 * 1000 + 1000;
  assert.equal((await h.auth.connection()).connected, false);
  const token = await h.auth.accessToken();
  assert.equal(token.ok ? null : token.code, "sign_in_again");
  assert.equal(oauthCalls(h).length, 0);
  assert.equal(h.store.value, null);
});

test("when GitHub can't be reached, a still-valid token is used and kept", async () => {
  const h = harness();
  const { access } = await signedIn(h);
  const stored = h.store.value;
  h.github.refreshReply = () => new Response("unavailable", { status: 503 });
  h.clock.ms = START + ACCESS_LIFE - 60 * 1000;
  assert.deepEqual(await h.auth.accessToken(), { ok: true, token: access, kind: "app" });
  h.clock.ms = START + ACCESS_LIFE + 60 * 1000;
  const late = await h.auth.accessToken();
  assert.equal(late.ok ? null : late.code, "upstream");
  assert.equal(h.store.value, stored, "a passing outage never signs anyone out");
});

test("a 401 refreshes once and retries the request", async () => {
  const h = harness();
  const old = await signedIn(h);
  h.github.revoke(old.access);
  const user = await h.client.getUser();
  assert.ok(user.ok);
  const urls = h.github.requests.map((r) => r.url);
  assert.deepEqual(urls, [
    "https://api.github.com/user",
    "https://github.com/login/oauth/access_token",
    "https://api.github.com/user",
  ]);
});

test("a 401 whose refresh is refused means signing in again", async () => {
  const h = harness();
  const old = await signedIn(h);
  h.github.revoke(old.access);
  h.github.refreshReply = badRefresh;
  const got = await h.client.getRepo("sam-lee", "notes");
  assert.equal(got.ok ? null : got.code, "sign_in_again");
  assert.equal(h.store.value, null);
  assertNoSecrets(got, h.github.secrets);
});

test("a refresh that's due with no client ID set is github_app_not_configured", async () => {
  const h = harness();
  await signedIn(h);
  h.settings.clientId = null;
  h.clock.ms = START + ACCESS_LIFE + 1000;
  const token = await h.auth.accessToken();
  assert.equal(token.ok ? null : token.code, "github_app_not_configured");
});

test("a 401 on an old token hands out the newer one, and deletes nothing", async () => {
  const h = harness();
  const old = await signedIn(h);
  h.github.revoke(old.access);
  h.github.refreshReply = badRefresh;
  await signedIn(h);
  const newer = h.store.value;
  const token = await h.auth.afterUnauthorized(old.access);
  assert.ok(token.ok, "the newer token is handed out instead");
  assert.equal(h.store.value, newer);
});

test("a refused refresh never deletes a sign-in that happened meanwhile", async () => {
  const h = harness();
  await signedIn(h);
  h.clock.ms = START + ACCESS_LIFE + 1000;
  const newer = JSON.stringify({
    kind: "pat",
    accessToken: fakeSecret("github_pat", "_11NEWER0abcdefghijklmnop"),
  });
  h.github.refreshReply = () => {
    h.store.value = newer;
    return badRefresh();
  };
  const token = await h.auth.accessToken();
  assert.equal(token.ok ? null : token.code, "sign_in_again");
  assert.equal(h.store.value, newer);
});

test("the connection reads the store only, and never holds a token", async () => {
  const h = harness();
  assert.deepEqual(await h.auth.connection(), {
    connected: false,
    method: null,
    accessExpiresAt: null,
    refreshExpiresAt: null,
  });
  await signedIn(h);
  const connection = await h.auth.connection();
  assert.deepEqual(connection, {
    connected: true,
    method: "app",
    accessExpiresAt: new Date(START + ACCESS_LIFE).toISOString(),
    refreshExpiresAt: new Date(START + 15897600 * 1000).toISOString(),
  });
  assert.equal(h.github.requests.length, 0);
  assertNoSecrets(connection, h.github.secrets);
  h.store.value = "{not json";
  assert.equal((await h.auth.connection()).connected, false);
});

test("a bare token from PATCHIT_GITHUB_TOKEN is used as a PAT, or an app token by its prefix", async () => {
  const h = harness();
  h.store.value = ` ${fakeSecret("github_pat", "_11AAAAAAA0abcdefghijklmnopqrstuvwxyz")} \n`;
  assert.deepEqual(await h.auth.accessToken(), {
    ok: true,
    token: fakeSecret("github_pat", "_11AAAAAAA0abcdefghijklmnopqrstuvwxyz"),
    kind: "pat",
  });
  h.store.value = fakeSecret("ghu", "_16C7e42F292c6912E7710c838347Ae178B4a");
  const app = await h.auth.accessToken();
  assert.equal(app.ok && app.kind, "app");
  h.store.value = "Bearer x";
  const bad = await h.auth.accessToken();
  assert.equal(bad.ok ? null : bad.code, "sign_in_again");
});

test("a PAT that GitHub rejects isn't refreshed", async () => {
  const h = harness();
  h.github.addPat(fakeSecret("github_pat", "_11BBBBBBB0abcdefghijklmnopqrstuvwxyz"));
  h.github.patRepos = [repo("sam-lee", "notes")];
  assert.equal(
    (await h.auth.savePat(fakeSecret("github_pat", "_11BBBBBBB0abcdefghijklmnopqrstuvwxyz"))).ok,
    true,
  );
  h.github.revoke(fakeSecret("github_pat", "_11BBBBBBB0abcdefghijklmnopqrstuvwxyz"));
  const listed = await h.client.listRepos();
  assert.equal(listed.ok ? null : listed.code, "token_rejected");
  assert.equal(listed.ok ? null : apiErrorCode(listed), "invalid_token");
  assert.equal(oauthCalls(h).length, 0);
});

test("key store failures are typed, and their details never quote the token", async () => {
  const h = harness();
  const grant = {
    accessToken: fakeSecret("ghu", "_AAAAbbbbCCCCdddd1111"),
    refreshToken: fakeSecret("ghr", "_EEEEffffGGGGhhhh2222"),
  };
  h.store.throwOnSet = (value) => new Error(`Credential Manager refused ${value}`);
  const thrown = await h.auth.saveGrant(grant);
  assert.equal(thrown.ok ? null : thrown.code, "store_unavailable");
  assert.ok(!thrown.ok && thrown.detail?.includes("Credential Manager refused"));
  assertNoSecrets(thrown, [grant.accessToken, grant.refreshToken]);

  h.store.throwOnSet = null;
  h.store.setReply = { ok: false, reason: "managed_externally" };
  const managed = await h.auth.saveGrant(grant);
  assert.equal(managed.ok ? null : managed.code, "managed_externally");
  assert.equal(managed.ok ? null : apiErrorCode(managed), "key_managed_externally");
  assert.equal((await h.auth.savePat("not a token")).ok, false);
});

test("disconnect deletes the token from the store", async () => {
  const h = harness();
  await signedIn(h);
  assert.deepEqual(await h.auth.disconnect(), { ok: true });
  assert.equal(h.store.value, null);
  assert.equal(h.github.requests.length, 0);
});
