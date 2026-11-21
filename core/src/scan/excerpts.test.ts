import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { secret, stored, workflow } from "../../test/fixtures/findings/builders.ts";
import {
  done,
  fakeRedact,
  fakeScanners,
  fakeToken,
  localRequest,
  scanDeps,
  type Workspace,
  workspace,
  zizmorDone,
} from "../../test/fixtures/scan/fakes.ts";
import { credentialUrl } from "../../test/fixtures/secrets.ts";
import { REDACT_INPUT_MAX, type Redaction, redactLines } from "../scanners/betterleaks/redact.ts";
import { computeExcerpts } from "./excerpts.ts";
import { scanResult } from "./result.ts";
import { runScan } from "./run-scan.ts";

const lines = (n: number, at: Record<number, string> = {}) =>
  Array.from({ length: n }, (_, i) => at[i + 1] ?? `line ${i + 1}`).join("\n");

let ws: Workspace;
afterEach(async () => {
  await ws?.remove();
});

const textOf = (excerpt: unknown): string => {
  assert.ok(typeof excerpt === "object" && excerpt !== null && "ranges" in excerpt);
  return (excerpt as { ranges: { text: string }[] }).ranges.map((r) => r.text).join("\n");
};

describe("excerpts: nothing secret is ever stored", () => {
  test("planted tokens never reach the result, and .env-style files are never excerpted", async () => {
    const tokens = [fakeToken(), fakeToken(), fakeToken(), fakeToken()];
    const zwsp = String.fromCodePoint(0x200b);
    // A token split by a zero-width space is whole again once cleaned, so Betterleaks sees it
    const split = `${tokens[3]?.slice(0, 10)}${zwsp}${tokens[3]?.slice(10)}`;
    ws = await workspace({
      ".github/workflows/ci.yml": lines(40, {
        12: `      env: { TOKEN: "${tokens[0]}" }`,
        14: `      # contact admin@example.com at 10.1.2.3 or ${credentialUrl("https", "bot", "pw", "example.com/x")}`,
        16: `      key: "${split}"`,
      }),
      "src/config.ts": lines(10, { 3: `const apiKey = "${tokens[1]}";` }),
      ".env": `GITHUB_TOKEN=${tokens[2]}\n`,
    });
    const w = workflow();
    const s = secret();
    const env = secret({ path: ".env", line: 1, tracked: "untracked" });
    const { scanners } = fakeScanners({ tree: done([s, env]), zizmor: zizmorDone([w]) });
    const { scan } = await runScan(localRequest(ws), scanDeps(ws, scanners).deps);
    const whole = JSON.stringify(scan);
    for (const token of tokens) assert.ok(!whole.includes(token), "a planted token was stored");
    assert.ok(!whole.includes(split));
    assert.equal(scan.excerpts[env.fingerprint], undefined);
    const ci = textOf(scan.excerpts[w.fingerprint]).split("\n");
    assert.equal(ci[11], "[REDACTED:github-pat]");
    assert.equal(ci[15], "[REDACTED:github-pat]");
    assert.equal(
      ci[13],
      "      # contact [EMAIL] at [IP] or https://[REDACTED:url-credentials]@example.com/x",
    );
    assert.equal(textOf(scan.excerpts[s.fingerprint]).split("\n")[2], "[REDACTED:generic-api-key]");
  });

  test("a private key that starts above the window is still whole when Betterleaks reads it", async () => {
    const body = (n: number) => `${String(n).padStart(3, "0")}${"Q".repeat(61)}`;
    const at: Record<number, string> = { 30: "-----BEGIN KEY-----", 56: "-----END KEY-----" };
    for (let n = 31; n < 56; n++) at[n] = body(n);
    ws = await workspace({ "a.yml": lines(100, at) });
    const w = workflow({ path: "a.yml", line: 60 });
    // Flags a block only when both its ends were sent, as a multi-line rule does
    const redact = async (text: string) => {
      const all = text.split("\n");
      const begin = all.findIndex((l) => l.includes("BEGIN KEY"));
      const end = all.findIndex((l) => l.includes("END KEY"));
      const marks =
        begin === -1 || end === -1
          ? []
          : [{ startLine: begin + 1, endLine: end + 1, ruleId: "private-key" }];
      return {
        ok: true as const,
        text: redactLines(text, marks) ?? "",
        redactedLines: marks.length,
      };
    };
    const result = await computeExcerpts([w], [], { scanRoot: ws.project, redact });
    assert.ok(result.ok);
    if (!result.ok) return;
    const excerpt = result.excerpts[w.fingerprint];
    assert.ok(excerpt !== undefined && "ranges" in excerpt);
    assert.deepEqual(
      excerpt.ranges.map((r) => [r.startLine, r.endLine]),
      [[40, 80]],
    );
    const text = textOf(excerpt).split("\n");
    assert.ok(text.slice(0, 17).every((l) => l === "[REDACTED:private-key]"));
    assert.ok(!text.some((l) => l.includes("QQQQ")));
  });

  test("a secret's own lines are replaced even when Betterleaks flags nothing", async () => {
    ws = await workspace({ "src/config.ts": lines(10, { 3: "pw = 'correct-horse-battery'" }) });
    const s = secret();
    const { scanners } = fakeScanners({
      tree: done([s]),
      redact: async (text) => ({ ok: true, text, redactedLines: 0 }),
    });
    const { scan } = await runScan(localRequest(ws), scanDeps(ws, scanners).deps);
    assert.ok(!JSON.stringify(scan).includes("correct-horse-battery"));
    assert.equal(textOf(scan.excerpts[s.fingerprint]).split("\n")[2], "[REDACTED:generic-api-key]");
  });

  test("carried secrets' lines are redacted too, in another finding's excerpt", async () => {
    ws = await workspace({
      ".github/workflows/ci.yml": lines(30, { 8: "      password: hunter2-but-longer" }),
    });
    const w = workflow();
    const carried = secret({ path: ".github/workflows/ci.yml", line: 8 });
    const { scanners } = fakeScanners({
      zizmor: zizmorDone([w]),
      tree: {
        state: "failed",
        failure: "timed_out",
        message: "timed out",
        action: "retry",
        partial: false,
        findings: [],
        commitDates: {},
        notes: [],
      },
      redact: async (text) => ({ ok: true, text, redactedLines: 0 }),
    });
    const request = localRequest(ws, { previous: [stored(carried)] });
    const { scan } = await runScan(request, scanDeps(ws, scanners).deps);
    assert.ok(!JSON.stringify(scan).includes("hunter2-but-longer"));
  });

  test("a failed redaction stores the error, never the text", async () => {
    const token = fakeToken();
    ws = await workspace({ ".github/workflows/ci.yml": lines(30, { 9: `t: ${token}` }) });
    const w = workflow();
    const failing = async (): Promise<Redaction> => ({
      ok: false,
      reason: "failed",
      message: "Betterleaks timed out",
    });
    const { scanners } = fakeScanners({ zizmor: zizmorDone([w]), redact: failing });
    const { scan } = await runScan(localRequest(ws), scanDeps(ws, scanners).deps);
    assert.deepEqual(scan.excerpts[w.fingerprint], { error: "redaction_failed" });
    assert.ok(!JSON.stringify(scan).includes(token));
    assert.ok(!JSON.stringify(scan).includes("line 9"));
    assert.ok(scan.notes.some((n) => n.startsWith("No excerpt was stored for 1 file")));
  });

  test("Betterleaks answering with the wrong number of lines is a failure too", async () => {
    ws = await workspace({ ".github/workflows/ci.yml": lines(30) });
    const w = workflow();
    const { scanners } = fakeScanners({
      zizmor: zizmorDone([w]),
      redact: async (text) => ({ ok: true, text: `${text}\nextra`, redactedLines: 0 }),
    });
    const { scan } = await runScan(localRequest(ws), scanDeps(ws, scanners).deps);
    assert.deepEqual(scan.excerpts[w.fingerprint], { error: "redaction_failed" });
  });

  test("a root file named __proto__ keeps its excerpt and target through a round trip", async () => {
    ws = await workspace({ __proto__: lines(10, { 4: "k = 'x'" }) });
    const s = secret({ path: "__proto__", line: 4 });
    const { scanners } = fakeScanners({ tree: done([s]) });
    const { scan } = await runScan(localRequest(ws), scanDeps(ws, scanners).deps);
    const back = scanResult.parse(JSON.parse(JSON.stringify(scan)));
    assert.ok(Object.hasOwn(back.excerpts, s.fingerprint));
    assert.ok(Object.hasOwn(back.targets, "file:__proto__"));
    assert.deepEqual(back.targets["file:__proto__"], [
      { kind: "rotate", ruleId: "generic-api-key" },
    ]);
    assert.equal(Object.getPrototypeOf(back.excerpts), Object.prototype);
    assert.equal(back.findings[0]?.location.path, "__proto__");
  });
});

describe("excerpts: what is read", () => {
  test("±20 lines, merged per file into one Betterleaks run, unreadable files named", async () => {
    ws = await workspace({ "a.yml": lines(100), "b.yml": lines(5) });
    const near = workflow({ path: "a.yml", line: 30, route: ["jobs", "near"] });
    const far = workflow({ path: "a.yml", line: 90, endLine: 95, route: ["jobs", "far"] });
    const short = workflow({ path: "b.yml", line: 2 });
    const missing = workflow({ path: "gone.yml", line: 2 });
    const archived = secret({ path: "bundle.zip!inner/key.txt", line: 1 });
    const sent: string[] = [];
    const result = await computeExcerpts([near, far, short, missing, archived], [], {
      scanRoot: ws.project,
      redact: async (text) => {
        sent.push(text);
        return fakeRedact(text);
      },
    });
    assert.ok(result.ok);
    if (!result.ok) return;
    const range = (fp: string) => {
      const e = result.excerpts[fp];
      return e !== undefined && "ranges" in e ? e.ranges.map((r) => [r.startLine, r.endLine]) : e;
    };
    assert.deepEqual(range(near.fingerprint), [[10, 50]]);
    assert.deepEqual(range(far.fingerprint), [[70, 100]]);
    assert.deepEqual(range(short.fingerprint), [[1, 5]]);
    assert.deepEqual(range(missing.fingerprint), { error: "unreadable" });
    assert.deepEqual(range(archived.fingerprint), { error: "unreadable" });
    assert.equal(sent.length, 1);
  });

  test("a long line is cut after redaction, and a long span is capped", async () => {
    const token = fakeToken();
    ws = await workspace({
      "a.yml": lines(200, { 5: `${"x".repeat(900)}`, 6: `${"y".repeat(790)}${token}` }),
    });
    const wide = workflow({ path: "a.yml", line: 5, endLine: 190 });
    const result = await computeExcerpts([wide], [], { scanRoot: ws.project, redact: fakeRedact });
    assert.ok(result.ok);
    if (!result.ok) return;
    const text = textOf(result.excerpts[wide.fingerprint]).split("\n");
    assert.equal(text.length, 4 + 60 + 20);
    assert.equal(text[4]?.length, 800);
    assert.ok(text[4]?.endsWith("…"));
    assert.equal(text[5], "[REDACTED:github-pat]");
  });

  test("Betterleaks gets each line cut to 4,000 characters, in runs under its input cap", async () => {
    const files: Record<string, string> = {};
    for (const name of ["a", "b", "c", "d", "e", "f", "g"])
      files[`${name}.yml`] = lines(45, {}).replace(/line/g, "z".repeat(9000));
    ws = await workspace(files);
    const found = ["a", "b", "c", "d", "e", "f", "g"].map((name) =>
      workflow({ path: `${name}.yml`, line: 21 }),
    );
    const sent: string[] = [];
    const result = await computeExcerpts(found, [], {
      scanRoot: ws.project,
      redact: async (text) => {
        sent.push(text);
        return fakeRedact(text);
      },
    });
    assert.ok(result.ok);
    assert.ok(sent.length > 1, "more than 1 MiB of lines needs more than one run");
    for (const text of sent) {
      assert.ok(Buffer.byteLength(text) <= REDACT_INPUT_MAX);
      assert.ok(text.split("\n").every((line) => line.length <= 4000));
    }
  });

  test("a cancel during redaction stops the excerpts", async () => {
    ws = await workspace({ "a.yml": lines(10) });
    const controller = new AbortController();
    const result = await computeExcerpts([workflow({ path: "a.yml", line: 2 })], [], {
      scanRoot: ws.project,
      signal: controller.signal,
      redact: async () => {
        controller.abort();
        return { ok: false, reason: "failed", message: "the secret check was cancelled" };
      },
    });
    assert.deepEqual(result, { ok: false, error: "cancelled" });
  });
});
