import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fetchVia, startFakeServer } from "../../../test/fixtures/install/fake-server.ts";
import { type TempCache, tempCache } from "../../../test/fixtures/install/temp-cache.ts";
import { PLANTED, repoDir } from "../../../test/fixtures/zizmor/captures.ts";
import { installScanner } from "../install/install.ts";
import { loadPins, type Pins, type PlatformName, platformPinFor } from "../install/pins.ts";
import { currentHost, platformName } from "../install/platform.ts";
import { verifyInstalled } from "../install/verify.ts";
import { RUN_LIMITS } from "../run/limits.ts";
import { runScanner } from "../run/scanner.ts";
import { parseZizmorJson } from "./json.ts";
import { NONE_PARSED, type ZizmorLane } from "./read.ts";
import { runZizmor } from "./run.ts";
import { zizmorSuppression } from "./suppressed.ts";

// Runs the pinned zizmor for real: PATCHIT_INTEGRATION=1, and PATCHIT_SCANNER_ASSETS set to a
// folder holding zizmor/<release asset>, already downloaded and verified
const ASSETS = process.env.PATCHIT_SCANNER_ASSETS;
const skip = process.env.PATCHIT_INTEGRATION !== "1" || ASSETS === undefined;

describe("zizmor v1.32.0, installed and run for real", { skip }, () => {
  let pins: Pins;
  let platform: PlatformName | null;
  let cache: TempCache;
  let work: string;

  before(async () => {
    pins = await loadPins();
    platform = platformName(currentHost());
    const pin = platformPinFor(pins, "zizmor", platform);
    assert.ok(pin !== undefined && ASSETS !== undefined, "no zizmor build for this machine");
    const server = await startFakeServer();
    const tool = pins.tools.zizmor;
    server.routes.set(`/${tool.repo}/releases/download/${tool.version}/${pin.asset}`, {
      body: await readFile(join(ASSETS, "zizmor", pin.asset)),
    });
    cache = await tempCache();
    const installed = await installScanner({
      ...cache,
      fetch: fetchVia(server),
      pins,
      tool: "zizmor",
      platform,
    });
    await server.close();
    assert.ok(installed.ok, installed.ok ? "" : installed.message);
    work = await mkdtemp(join(tmpdir(), "patchit-zizmor-it-"));
  });

  after(async () => {
    await cache?.cleanup();
    if (work !== undefined) await rm(work, { recursive: true, force: true });
  });

  // A copy outside any git repository, as a tarball's scan root would be
  async function copyOf(name: string, gitRoot = false): Promise<string> {
    const dest = join(work, `${name}${gitRoot ? "-git" : ""}`);
    await cp(repoDir(name), dest, { recursive: true });
    if (gitRoot) await mkdir(join(dest, ".git"));
    return dest;
  }

  const scan = (scanRoot: string) =>
    runZizmor({ pins, platform, scannersDir: cache.scannersDir, scanRoot });

  function done(lane: ZizmorLane): Extract<ZizmorLane, { state: "done" }> {
    assert.equal(lane.state, "done", JSON.stringify(lane));
    if (lane.state !== "done") throw new Error("unreachable");
    assert.ok(!PLANTED.some((p) => JSON.stringify(lane).includes(p)));
    return lane;
  }

  test("the planted config and the ignore comment hide nothing from patchit", async () => {
    const root = await copyOf("bad");
    const lane = done(await scan(root));
    assert.deepEqual(
      lane.hits.map((h) => h.finding.workflow.ruleId),
      [
        "artipacked",
        "excessive-permissions",
        "excessive-permissions",
        "dangerous-triggers",
        "template-injection",
        "unpinned-uses",
        "unpinned-uses",
        "anonymous-definition",
        "concurrency-limits",
      ],
    );
    assert.equal(lane.highest, "high");
    const lines = (await readFile(join(root, ".github/workflows/bad.yml"), "utf8")).split("\n");
    const marks = lane.hits.map((h) => zizmorSuppression(h, (n) => lines[n - 1] ?? null));
    assert.deepEqual(
      marks.map((m) => m?.line ?? null),
      [null, null, null, null, null, null, 15, null, null],
    );

    // Without patchit's flags, the same folder's own config and comment hide them
    const installed = await verifyInstalled({
      pins,
      tool: "zizmor",
      platform,
      scannersDir: cache.scannersDir,
    });
    assert.equal(installed.state, "ok");
    if (installed.state !== "ok") return;
    const sha256 = platformPinFor(pins, "zizmor", platform)?.binarySha256 ?? "";
    const count = async (args: string[]) => {
      const run = await runScanner({
        binary: { path: installed.path, sha256 },
        tool: { tool: "zizmor" },
        args: () => [...args, "--format=json-v1", root],
        limits: RUN_LIMITS.zizmor,
      });
      assert.equal(run.kind, "ran");
      const parsed = run.kind === "ran" ? parseZizmorJson(run.result.stdout) : null;
      return parsed?.ok === true ? parsed.value.length : -1;
    };
    assert.equal(await count(["--offline"]), 0);
    assert.equal(await count(["--offline", "--no-config"]), 5);
  });

  test("a broken file is listed, by name, beside the files that were read", async () => {
    for (const gitRoot of [false, true]) {
      const lane = done(await scan(await copyOf("mixed", gitRoot)));
      assert.deepEqual(lane.notParsed, {
        paths: [".github/workflows/broken.yml", ".github/workflows/not-a-workflow.yml"],
        unnamed: 0,
      });
      const paths = lane.hits.map((h) => h.finding.location.path);
      assert.ok(paths.includes("actions/setup/action.yml"));
      assert.ok(paths.includes(".github/dependabot.yml"));
      assert.equal(paths.includes("sub/.github/workflows/nested.yml"), !gitRoot);
    }
  });

  test("exit 3 is not checked: with the broken file named, or with nothing to read", async () => {
    assert.deepEqual(await scan(await copyOf("unparsed")), {
      state: "not_checked",
      reason: NONE_PARSED,
      notParsed: { paths: [".github/workflows/broken.yml"], unnamed: 0 },
    });
    assert.deepEqual(await scan(await copyOf("empty")), {
      state: "not_checked",
      reason: "no workflows, actions, Dependabot or pre-commit files",
      notParsed: { paths: [], unnamed: 0 },
    });
  });
});
