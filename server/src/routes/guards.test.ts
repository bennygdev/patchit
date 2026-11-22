import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { pkg, secret } from "../../test/fixtures/api/findings.ts";
import { type Api, addLocal, openApi, scanAndWait } from "../../test/fixtures/api/harness.ts";
import { fakeSecret } from "../../test/fixtures/secrets.ts";
import { errorCode, JSON_HEADERS } from "../http/test-app.ts";

let api: Api;
afterEach(async () => {
  await api?.close();
});

const ID = "0d1f5a37-2b8e-4c61-9f0a-7e3b2c1d4a55";
const FP = "a".repeat(64);
const UNIT = "b".repeat(16);

// One route of every group; each must refuse another origin and a missing session
const ROUTES: [method: string, path: string, body?: unknown][] = [
  ["GET", "/api/app"],
  ["POST", "/api/github/pat", { token: `github_pat_${"x".repeat(40)}` }],
  ["GET", "/api/github/repos"],
  ["POST", "/api/repos", { kind: "local", path: "/" }],
  ["DELETE", `/api/repos/${ID}`],
  ["POST", "/api/uploads", { label: "x", fileCount: 1, totalBytes: 1 }],
  ["POST", `/api/repos/${ID}/scans`, { history: false, trigger: "user" }],
  ["GET", `/api/scans/${ID}/events`],
  ["POST", `/api/scans/${ID}/ai/stop`, {}],
  ["GET", `/api/repos/${ID}/findings?scan=latest`],
  ["POST", `/api/repos/${ID}/resolutions`, { fingerprints: [FP] }],
  ["POST", `/api/repos/${ID}/done`, { fingerprints: [FP] }],
  ["DELETE", `/api/repos/${ID}/done/${FP}`],
  ["PUT", `/api/repos/${ID}/baseline`, { scanId: ID }],
  ["GET", `/api/repos/${ID}/prompts/${UNIT}`],
  [
    "POST",
    "/api/ai/consent",
    { provider: "ollama", baseUrl: "http://127.0.0.1:11434/v1/", trainsOnInput: false },
  ],
  ["POST", "/api/ai/explain", { repoId: ID, unitId: UNIT, regenerate: false }],
  ["PATCH", "/api/settings", { daily: { enabled: false } }],
  ["PUT", "/api/keys/anthropic", { value: "sk-guarded-planted-0000" }],
  ["POST", "/api/doctor/install", { reinstall: true }],
  ["POST", "/api/threat/refresh", {}],
  ["POST", "/api/daily/run", {}],
  ["GET", `/api/repos/${ID}/export?format=json&scan=latest`],
  ["GET", `/api/repos/${ID}/stats`],
];

function init(method: string, body: unknown, headers: Record<string, string>): RequestInit {
  const write = method === "POST" || method === "PUT" || method === "PATCH";
  return {
    method,
    headers: { ...(write ? JSON_HEADERS : {}), ...headers },
    ...(write ? { body: JSON.stringify(body) } : {}),
  };
}

describe("every API group inherits the server's rules (DESIGN.md §13)", () => {
  for (const [method, path, body] of ROUTES) {
    const shown = path
      .split("?")[0]
      ?.replaceAll(ID, ":id")
      .replace(FP, ":fp")
      .replace(UNIT, ":unit");
    test(`${method} ${shown}: another origin and a missing session are refused`, async () => {
      api = await openApi();
      const foreign = await api.app.call(
        path,
        init(method, body, { cookie: api.cookie, origin: "http://127.0.0.1:9999" }),
      );
      assert.equal(foreign.status, 403);
      assert.equal(await errorCode(foreign), "forbidden_origin");
      const site = await api.app.call(
        path,
        init(method, body, { cookie: api.cookie, "sec-fetch-site": "cross-site" }),
      );
      assert.equal(await errorCode(site), "forbidden_origin");
      const anonymous = await api.app.call(path, init(method, body, {}));
      assert.equal(anonymous.status, 401);
      assert.equal(await errorCode(anonymous), "no_session");
      // Nothing a refused request asked for happened
      assert.equal(api.keychain.entries.size, 0);
      assert.equal(api.threat.refreshes, 0);
      assert.equal(api.scanners.installs.length, 0);
      assert.equal(api.s.settings.current().daily.enabled, true);
    });
  }
});

describe("keys and tokens never leave in a response or a log line", () => {
  test("across every read, after setting keys, a PAT and a device-flow sign-in", async () => {
    const planted = [
      fakeSecret("sk-ant", "-api03-planted-sweep-1234567890"),
      fakeSecret("sk-compat", "-planted-sweep-0987654321"),
    ];
    const pat = `github_pat_${"p".repeat(40)}`;
    api = await openApi({ files: { "src/config.ts": "a\nb\nconst apiKey = 1;\n" } });
    api.lanes.osv = [pkg()];
    api.lanes.tree = [secret()];
    const bodies: string[] = [];
    const record = async (method: string, path: string, body?: unknown) => {
      const res = await api.call(method, path, body);
      bodies.push(await res.text());
      return res;
    };
    await record("PUT", "/api/keys/anthropic", { value: planted[0] });
    await record("PATCH", "/api/settings", {
      ai: { provider: "openai-compatible", baseUrl: "https://llm.example.com/v1/" },
      github: { clientId: "Iv23liFakeClient01", appSlug: "my-scanner" },
    });
    await record("PUT", "/api/keys/openai-compatible", { value: planted[1] });
    await record("POST", "/api/github/pat", { token: pat });
    const start = await record("POST", "/api/github/device", {});
    assert.equal(start.status, 201);
    const flowId = JSON.parse(bodies.at(-1) ?? "{}").flowId as string;
    await api.s.github.flows.settled(flowId);
    await record("GET", `/api/github/device/${flowId}`);
    const repoId = await addLocal(api);
    const scanId = await scanAndWait(api, repoId);
    const units = JSON.parse(
      await (await api.call("GET", `/api/repos/${repoId}/findings?scan=latest`)).text(),
    ).units as { unitId: string }[];
    for (const path of [
      "/api/app",
      "/api/github",
      "/api/github/repos",
      "/api/repos",
      `/api/repos/${repoId}`,
      `/api/repos/${repoId}/scans`,
      `/api/scans/${scanId}`,
      `/api/scans/${scanId}/events`,
      `/api/repos/${repoId}/findings?scan=latest`,
      `/api/repos/${repoId}/findings/${secret().fingerprint}`,
      ...units.map((u) => `/api/repos/${repoId}/prompts/${u.unitId}`),
      "/api/settings",
      "/api/keys",
      "/api/doctor",
      "/api/daily",
      "/api/ai/providers",
      `/api/repos/${repoId}/export?format=json&scan=latest`,
      `/api/repos/${repoId}/export?format=sarif&scan=latest`,
      `/api/repos/${repoId}/stats`,
    ]) {
      const res = await record("GET", path);
      assert.ok(res.status < 500, path);
    }
    await record("POST", `/api/repos/${repoId}/prompts/batch`, { all: true });
    const secrets = [...planted, pat, ...api.github.secrets];
    const logged = [...api.lines, ...api.app.lines];
    for (const value of secrets) {
      for (const text of [...bodies, ...logged]) assert.ok(!text.includes(value));
    }
    assert.ok(bodies.length > 20);
  });
});
