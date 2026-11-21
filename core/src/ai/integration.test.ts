import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { planted, scenario } from "../../test/fixtures/ai/units.ts";
import { fetchVia, startFakeServer } from "../../test/fixtures/install/fake-server.ts";
import { type TempCache, tempCache } from "../../test/fixtures/install/temp-cache.ts";
import { redactWithBetterleaks } from "../scanners/betterleaks/redact.ts";
import { installScanner } from "../scanners/install/install.ts";
import { loadPins, platformPinFor } from "../scanners/install/pins.ts";
import { currentHost, platformName } from "../scanners/install/platform.ts";
import { aiPayload } from "./payload.ts";
import { prepareUnit } from "./prepare.ts";
import type { Redactor } from "./redact-pass.ts";

// The last redaction pass with the pinned Betterleaks for real: PATCHIT_INTEGRATION=1, and
// PATCHIT_SCANNER_ASSETS set to a folder holding betterleaks/<release asset>, already verified
const ASSETS = process.env.PATCHIT_SCANNER_ASSETS;
const skip = process.env.PATCHIT_INTEGRATION !== "1" || ASSETS === undefined;

describe("the AI payload's last redaction pass, with Betterleaks v1.10.1", { skip }, () => {
  let cache: TempCache;
  let work: string;
  let redact: Redactor;

  before(async () => {
    const pins = await loadPins();
    const platform = platformName(currentHost());
    const pin = platformPinFor(pins, "betterleaks", platform);
    assert.ok(pin !== undefined && ASSETS !== undefined, "no Betterleaks build for this machine");
    const server = await startFakeServer();
    const tool = pins.tools.betterleaks;
    server.routes.set(`/${tool.repo}/releases/download/${tool.version}/${pin.asset}`, {
      body: await readFile(join(ASSETS, "betterleaks", pin.asset)),
    });
    cache = await tempCache();
    const installed = await installScanner({
      ...cache,
      fetch: fetchVia(server),
      pins,
      tool: "betterleaks",
      platform,
    });
    await server.close();
    assert.ok(installed.ok, installed.ok ? "" : installed.message);
    work = await realpath(await mkdtemp(join(tmpdir(), "patchit-ai-it-")));
    const request = { pins, platform, scannersDir: cache.scannersDir, runner: { tmpRoot: work } };
    redact = (text) => redactWithBetterleaks(text, request);
  });

  after(async () => {
    await cache?.cleanup();
    if (work !== undefined) await rm(work, { recursive: true, force: true });
  });

  test("planted tokens in an excerpt and an advisory are gone; the payload keeps its shape", async () => {
    const tokens = planted();
    const { fileInput, packageInput } = scenario(tokens);
    const target = {
      provider: "anthropic" as const,
      model: "claude-haiku-5-5",
      trainsOnInput: false,
    };
    for (const input of [fileInput, packageInput]) {
      const prepared = await prepareUnit(input, target, redact);
      assert.ok(prepared.ok, prepared.ok ? "" : prepared.message);
      const text = prepared.value.payload;
      assert.equal(text.includes(tokens.inExcerpt), false);
      assert.equal(text.includes(tokens.inAdvisory), false);
      assert.match(text, /\[REDACTED:github-pat\]/);
      assert.equal(aiPayload.safeParse(JSON.parse(text)).success, true);
    }
  });
});
