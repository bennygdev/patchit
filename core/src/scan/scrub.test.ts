import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import {
  fakeScanners,
  fakeToken,
  localRequest,
  osvDone,
  scanDeps,
  type Workspace,
  workspace,
} from "../../test/fixtures/scan/fakes.ts";
import { fakeSecret } from "../../test/fixtures/secrets.ts";
import { runScan } from "./run-scan.ts";
import { scrubContext, scrubMessage } from "./scrub.ts";

const DATA =
  process.platform === "win32"
    ? "C:\\Users\\sam\\AppData\\Local\\patchit"
    : "/home/sam/.local/share/patchit";

describe("scrubMessage", () => {
  const ctx = scrubContext([{ path: DATA, label: "[data folder]" }], ["s3cret-value-123"]);

  test("folders in either slash style and any case, other absolute paths, secrets", () => {
    const forward = DATA.replaceAll("\\", "/");
    const text = [
      `read ${DATA}${process.platform === "win32" ? "\\" : "/"}cache\\osv\\x.zip`,
      `and ${forward.toUpperCase()}/tmp,`,
      "then D:\\work\\repo\\.env",
      "and /etc/passwd",
      fakeSecret("token ghp", "_abcdefghijklmnopqrstuvwxyz0123456789"),
      "key s3cret-value-123",
      `blob ${"Ab9".repeat(20)}`,
    ].join(" ");
    const out = scrubMessage(text, ctx, 500);
    assert.ok(!out.includes("sam"), out);
    assert.ok(!out.includes("passwd") && !out.includes("work"), out);
    assert.ok(!out.includes("ghp_") && !out.includes("s3cret") && !out.includes("Ab9Ab9"), out);
    assert.match(out, /^read \[data folder\] and \[data folder\]/);
  });

  test("paths with spaces, file links, home paths and a folder's look-alike sibling go too", () => {
    const named = scrubContext([{ path: "/srv/repo", label: "[folder]" }], []);
    const cases: [string, string][] = [
      ["at C:\\Users\\Sam Lee\\My Repo\\a.json now", "at [path] now"],
      ["see \\\\server\\share x\\b.txt", "see [path]"],
      ["file:///home/sam/key.txt and ~/work/app/.env", "[path] and [path]"],
      ["read /srv/repository-other/y and /srv/repo/z", "read [path] and [folder]"],
      ["C:\\x is missing a file", "[path] is missing a file"],
    ];
    for (const [text, expected] of cases) assert.equal(scrubMessage(text, named, 500), expected);
  });

  test("ordinary words, relative paths and URL origins stay readable", () => {
    const text = "OSV-Scanner read TOML/YAML and/or pnpm-lock.yaml at https://api.osv.dev/v1/query";
    assert.equal(
      scrubMessage(text, ctx, 500),
      "OSV-Scanner read TOML/YAML and/or pnpm-lock.yaml at https://api.osv.dev/[link]",
    );
  });

  test("control characters and escapes go; long text is clipped; empty says so", () => {
    const esc = String.fromCodePoint(0x1b);
    assert.equal(scrubMessage(`${esc}[31mred${esc}[0m\nnext`, ctx, 500), "red next");
    assert.equal([...scrubMessage("x".repeat(31).concat(" ").repeat(40), ctx, 50)].length, 50);
    assert.equal(scrubMessage("   ", ctx, 50), "No details.");
  });
});

let ws: Workspace;
afterEach(async () => {
  await ws?.remove();
});

describe("runScan: stored messages are scrubbed", () => {
  test("lane errors, reasons and notes hold no folder, path or token", async () => {
    ws = await workspace({ "a.txt": "x" });
    const token = fakeToken();
    const { scanners } = fakeScanners({
      osv: {
        state: "failed",
        failure: "exit_code",
        message: `couldn't read ${ws.project}/pnpm-lock.yaml with ${token} in ${ws.dataDir}`,
        action: "retry",
        ecosystems: [],
      },
      zizmor: {
        state: "not_checked",
        reason: `nothing at ${ws.tmpRoot}`,
        notParsed: { paths: [], unnamed: 0 },
        nothingToScan: false,
      },
      tree: {
        state: "done",
        findings: [],
        commitDates: {},
        notes: [`left out ${ws.project.replaceAll("\\", "/")}/x`],
      },
    });
    const { deps } = scanDeps(ws, scanners);
    const { scan } = await runScan(localRequest(ws), deps);
    const whole = JSON.stringify(scan);
    for (const leak of [ws.project, ws.dataDir, ws.tmpRoot, ws.dir, token]) {
      assert.ok(!whole.includes(leak), `stored ${leak}`);
      assert.ok(!whole.includes(leak.replaceAll("\\", "/")), `stored ${leak}`);
      assert.ok(!whole.includes(leak.replaceAll("\\", "\\\\")), `stored ${leak}`);
    }
    const osv = scan.lanes.find((l) => l.lane === "osv");
    assert.match(osv?.error?.message ?? "", /^couldn't read \[(scan )?folder\] with \[redacted\]/);
  });

  test("a lane's own notes are kept, once each", async () => {
    ws = await workspace({ "a.txt": "x" });
    const note = "Left out 2 OSV-Scanner results: the path was outside the scan folder.";
    const { scanners } = fakeScanners({ osv: { ...osvDone(), notes: [note, note] } });
    const { scan } = await runScan(localRequest(ws), scanDeps(ws, scanners).deps);
    assert.deepEqual(scan.notes, [note]);
  });
});
