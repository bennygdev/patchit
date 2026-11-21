import assert from "node:assert/strict";
import { test } from "node:test";
import { credentialUrl } from "../../test/fixtures/secrets.ts";
import { checkCompatibleBaseUrl, checkOllamaBaseUrl, parsePlainUrl } from "./urls.ts";

function problem(raw: string): string {
  const checked = parsePlainUrl(raw);
  return checked.ok ? "ok" : checked.problem;
}

test("plain https URLs pass, upper case is folded", () => {
  assert.equal(problem("https://api.github.com/user"), "ok");
  assert.equal(problem("https://API.GitHub.COM/user"), "ok");
  assert.equal(problem("https://api.github.com:443/user"), "ok");
  const checked = parsePlainUrl("https://API.GITHUB.COM/user");
  assert.equal(checked.ok && checked.url.origin, "https://api.github.com");
});

test("relative, odd and non-http URLs are refused", () => {
  for (const raw of ["/user", "//api.github.com/user", "api.github.com/user", "", "https:"]) {
    assert.equal(problem(raw), "bad_url", raw);
  }
  for (const raw of ["ftp://api.github.com/", "file:///etc/passwd", "data:text/plain,x"]) {
    assert.equal(problem(raw), "scheme_not_allowed", raw);
  }
});

test("spellings the parser would silently rewrite are refused", () => {
  const rewritten = [
    " https://api.github.com/user",
    "https://api.github.com/user\n",
    "https://api.gith\tub.com/user",
    "https://api.github.com\\@evil.example/",
    "https:api.github.com/user",
    "https://@api.github.com/user",
    "https://api.github.com%2eevil.example/",
    "https://ａpi.github.com/user",
    "https://аpi.github.com/user",
    "http://2130706433:11434/",
    "http://0x7f.0.0.1:11434/",
    "http://127.1:11434/",
    "http://017700000001:11434/",
    "http://[0:0:0:0:0:0:0:1]:8080/",
    "http://[::ffff:127.0.0.1]:8080/",
  ];
  for (const raw of rewritten) assert.equal(problem(raw), "bad_url", JSON.stringify(raw));
});

test("a user name or password is refused", () => {
  assert.equal(problem("https://evil.example@api.github.com/"), "url_credentials");
  assert.equal(
    problem(credentialUrl("https", "user", "pass", "api.github.com/")),
    "url_credentials",
  );
  assert.equal(problem(credentialUrl("http", "", "pass", "127.0.0.1:11434/")), "url_credentials");
});

test("plain http only reaches the four local names", () => {
  for (const raw of [
    "http://127.0.0.1:11434/",
    "http://localhost:8080/",
    "http://[::1]:8080/",
    "http://host.docker.internal:11434/",
  ]) {
    assert.equal(problem(raw), "ok", raw);
  }
  for (const raw of [
    "http://api.github.com/",
    "http://127.0.0.2:11434/",
    "http://localhost.:8080/",
    "http://10.0.0.5:8080/",
    "http://[::2]:8080/",
    "http://localhost.evil.example/",
  ]) {
    assert.equal(problem(raw), "scheme_not_allowed", raw);
  }
});

test("the openai-compatible base URL follows the base URL rules", () => {
  const allowed = [
    ["https://llm.example.com/v1", "https://llm.example.com"],
    ["https://10.0.0.5:8443/v1", "https://10.0.0.5:8443"],
    ["http://localhost:1234/v1", "http://localhost:1234"],
    ["http://[::1]:8080/v1", "http://[::1]:8080"],
  ];
  for (const [raw, origin] of allowed) {
    assert.deepEqual(checkCompatibleBaseUrl(raw ?? ""), { ok: true, origin }, raw);
  }
  const docker = "http://host.docker.internal:8000/v1";
  assert.deepEqual(checkCompatibleBaseUrl(docker, { mode: "docker" }), {
    ok: true,
    origin: "http://host.docker.internal:8000",
  });
  assert.equal(checkCompatibleBaseUrl(docker).ok, false, "npx is the default");
  assert.equal(checkCompatibleBaseUrl(docker, { mode: "npx" }).ok, false);
  assert.equal(
    checkCompatibleBaseUrl("https://host.docker.internal/v1", { mode: "npx" }).ok,
    false,
  );
  for (const raw of [
    "http://llm.example.com/v1",
    credentialUrl("https", "user", "s3cr3t", "llm.example.com/v1"),
    "llm.example.com/v1",
    "http://2130706433:8080/v1",
    "http://[::ffff:127.0.0.1]:8080/v1",
  ]) {
    const checked = checkCompatibleBaseUrl(raw);
    assert.equal(checked.ok, false, raw);
    assert.ok(!checked.ok && !checked.reason.includes("s3cr3t"), "the reason never echoes the URL");
  }
});

test("Ollama may change only its port, or use host.docker.internal in Docker", () => {
  assert.deepEqual(checkOllamaBaseUrl("http://127.0.0.1:11434/v1/"), {
    ok: true,
    origin: "http://127.0.0.1:11434",
  });
  assert.equal(checkOllamaBaseUrl("http://127.0.0.1:12000/v1/").ok, true);
  const docker = "http://host.docker.internal:11434/v1/";
  assert.equal(checkOllamaBaseUrl(docker, { mode: "docker" }).ok, true);
  // Outside Docker a hostile network's DNS could answer for the name
  assert.equal(checkOllamaBaseUrl(docker).ok, false);
  assert.equal(checkOllamaBaseUrl(docker, { mode: "npx" }).ok, false);
  for (const raw of [
    "https://127.0.0.1:11434/v1/",
    "http://localhost:11434/v1/",
    "http://[::1]:11434/v1/",
    "http://ollama.example.com:11434/v1/",
    "https://ollama.example.com/v1/",
  ]) {
    assert.equal(checkOllamaBaseUrl(raw).ok, false, raw);
  }
});
