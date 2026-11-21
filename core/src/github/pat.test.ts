import assert from "node:assert/strict";
import { test } from "node:test";
import { repo } from "../../test/fixtures/github/fake-github.ts";
import { assertNoSecrets, harness } from "../../test/fixtures/github/fakes.ts";
import { fakeSecret } from "../../test/fixtures/secrets.ts";
import { patResponse } from "../api/github.ts";
import { apiErrorCode } from "./failures.ts";
import { CLASSIC_TOKEN_WARNING, connectWithPat } from "./pat.ts";
import { parseStoredToken } from "./token.ts";

const PAT = fakeSecret(
  "github_pat",
  "_11DDDDDDD0abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ",
);

function setup() {
  const h = harness();
  const deps = { apiFetch: h.net.forPurpose("github-api"), auth: h.auth, now: h.clock.now };
  return { h, connect: (value: string) => connectWithPat(deps, value) };
}

test("a PAT is checked with GET /user and the repository list, then stored", async () => {
  const { h, connect } = setup();
  h.github.addPat(PAT);
  h.github.patRepos = [repo("sam-lee", "notes")];
  const result = await connect(`  ${PAT}\n`);
  assert.deepEqual(result, { ok: true, login: "sam-lee", warning: null });
  assert.ok(
    result.ok && patResponse.safeParse({ login: result.login, warning: result.warning }).success,
  );
  assert.deepEqual(
    h.github.requests.map((r) => r.url),
    ["https://api.github.com/user", "https://api.github.com/user/repos?per_page=1"],
  );
  assert.deepEqual(parseStoredToken(h.store.value ?? ""), { kind: "pat", accessToken: PAT });
  assertNoSecrets(result, [PAT]);
  const connection = await h.auth.connection();
  assert.equal(connection.method, "pat");
  assertNoSecrets(connection, [PAT]);
});

test("a classic token is accepted with a warning; the warning never holds the token", async () => {
  const { h, connect } = setup();
  const classic = fakeSecret("ghp", "_0123456789abcdefghijklmnopqrstuvwxyzAB");
  h.github.addPat(classic);
  const result = await connect(classic);
  assert.deepEqual(result, { ok: true, login: "sam-lee", warning: CLASSIC_TOKEN_WARNING });
  assertNoSecrets(result, [classic]);
});

test("a PAT GitHub rejects is invalid_token and isn't stored", async () => {
  const { h, connect } = setup();
  const result = await connect(PAT);
  assert.equal(result.ok ? null : result.code, "token_rejected");
  assert.equal(result.ok ? null : apiErrorCode(result), "invalid_token");
  assert.equal(h.store.value, null);
  assertNoSecrets(result, [PAT]);
});

test("a value that isn't a token is refused before anything is sent", async () => {
  const { h, connect } = setup();
  for (const value of ["", "not a token", "ghp_abc\r\nX-Injected: 1", "ghp_abc def", "tok€n"]) {
    const result = await connect(value);
    assert.equal(result.ok ? null : result.code, "token_rejected");
    assertNoSecrets(result, ["ghp_abc"]);
  }
  assert.equal(h.github.requests.length, 0);
});

test("with nowhere to keep it, the PAT isn't even checked", async () => {
  const { h, connect } = setup();
  h.store.canWrite = false;
  const result = await connect(PAT);
  assert.equal(result.ok ? null : apiErrorCode(result), "key_store_unavailable");
  assert.equal(h.github.requests.length, 0);
});

test("a PAT that can't list repositories is refused and not stored", async () => {
  const { h, connect } = setup();
  h.github.addPat(PAT);
  const refused = JSON.stringify({ message: "Resource not accessible by personal access token" });
  h.github.override = (url) =>
    url.pathname === "/user/repos" ? new Response(refused, { status: 403 }) : null;
  const result = await connect(PAT);
  assert.equal(result.ok ? null : result.code, "forbidden");
  assert.equal(h.store.value, null);
  assertNoSecrets(result, [PAT]);
});
