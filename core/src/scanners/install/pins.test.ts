import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadPins, PLATFORM_NAMES, parsePins, releaseAssetUrl, TOOL_NAMES } from "./pins.ts";

const raw = async (): Promise<unknown> =>
  JSON.parse(await readFile(new URL("../pins.json", import.meta.url), "utf8"));

function setPath(target: unknown, path: string[], value: unknown): void {
  let node = target;
  for (const key of path.slice(0, -1)) {
    assert.ok(typeof node === "object" && node !== null);
    node = (node as Record<string, unknown>)[key];
  }
  assert.ok(typeof node === "object" && node !== null);
  (node as Record<string, unknown>)[path.at(-1) ?? ""] = value;
}

test("the committed pins.json is valid and covers every platform but zizmor on Windows on Arm", async () => {
  const pins = await loadPins();
  for (const tool of TOOL_NAMES) {
    const platforms = Object.keys(pins.tools[tool].platforms).sort();
    const expected = PLATFORM_NAMES.filter((p) => !(tool === "zizmor" && p === "win-arm64")).sort();
    assert.deepEqual(platforms, expected, tool);
  }
  const osv = pins.tools["osv-scanner"];
  const linux = osv.platforms["linux-x64"];
  assert.ok(linux);
  assert.equal(
    releaseAssetUrl(osv, linux),
    "https://github.com/google/osv-scanner/releases/download/v2.7.1/osv-scanner_linux_amd64",
  );
});

test("refuses pre-releases, loose identities and inconsistent entries", async () => {
  const cosign = ["tools", "betterleaks", "identity", "certificateIdentity"];
  const zizmorLinux = ["tools", "zizmor", "platforms", "linux-x64"];
  const osvLinux = ["tools", "osv-scanner", "platforms", "linux-x64"];
  const workflows = "https://github.com/betterleaks/betterleaks/.github/workflows";
  const validPin = (await loadPins()).tools.zizmor.platforms["linux-x64"];
  const mutations: [string, string[], unknown][] = [
    ["pre-release", ["tools", "betterleaks", "version"], "v2.0.0-rc.9"],
    ["other tag", cosign, `${workflows}/release.yml@refs/tags/v1.10.0`],
    ["pattern", cosign, "https://github.com/betterleaks/.*@refs/tags/v1.10.1"],
    [
      "other repo",
      cosign,
      "https://github.com/evil/betterleaks/.github/workflows/release.yml@refs/tags/v1.10.1",
    ],
    ["workflow path", cosign, `${workflows}/../../x/release.yml@refs/tags/v1.10.1`],
    ["not a workflow file", cosign, `${workflows}/releaseXyml@refs/tags/v1.10.1`],
    ["slsa tag", ["tools", "osv-scanner", "identity", "sourceTag"], "v2.7.0"],
    ["attestation ref", ["tools", "zizmor", "identity", "sourceRef"], "refs/heads/main"],
    ["short hash", [...zizmorLinux, "sha256"], "abc"],
    ["bare binary with an entry", [...osvLinux, "entry"], "osv-scanner"],
    ["bare binary with another hash", [...osvLinux, "binarySha256"], "0".repeat(64)],
    ["archive without an entry", [...zizmorLinux, "entry"], null],
    ["traversing entry", [...zizmorLinux, "entry"], "../zizmor"],
    ["asset with a slash", [...zizmorLinux, "asset"], "a/b.tar.gz"],
    ["unknown platform", ["tools", "zizmor", "platforms", "freebsd-x64"], validPin],
    ["unknown field", ["tools", "zizmor", "extra"], true],
  ];
  for (const [label, path, value] of mutations) {
    const pins = await raw();
    setPath(pins, path, value);
    assert.equal(parsePins(pins).ok, false, label);
  }
  assert.equal(parsePins(await raw()).ok, true);
});
