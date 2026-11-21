import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { dockerPlatform, localAssetFetch } from "./local-assets.ts";

const RELEASE = "https://github.com/example/tool/releases/download/v1.2.3";

describe("Docker platforms", () => {
  test("maps BuildKit's architectures to the Linux pins", () => {
    assert.equal(dockerPlatform("amd64"), "linux-x64");
    assert.equal(dockerPlatform("arm64"), "linux-arm64");
  });

  test("has no scanners for other architectures", () => {
    for (const arch of ["arm", "386", "riscv64", "", "toString", "__proto__"]) {
      assert.equal(dockerPlatform(arch), null, arch);
    }
  });
});

describe("local scanner assets", () => {
  let dir = "";
  const downloaded: string[] = [];
  const fallback: typeof fetch = async (input) => {
    downloaded.push(String(input));
    return new Response("from the network", { status: 200 });
  };

  before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "patchit-assets-test-"));
    await writeFile(path.join(dir, "tool_linux_amd64.tar.gz"), "local bytes");
    await mkdir(path.join(dir, "tool_linux_arm64.tar.gz"));
  });
  after(() => rm(dir, { recursive: true, force: true }));

  test("serves a regular file by its asset name, with its length", async () => {
    const lines: string[] = [];
    const fetch = localAssetFetch(dir, fallback, (line) => lines.push(line));
    const response = await fetch(`${RELEASE}/tool_linux_amd64.tar.gz`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-length"), "11");
    assert.equal(await response.text(), "local bytes");
    assert.equal(lines.length, 1);
  });

  test("downloads what the folder doesn't hold as a regular file", async () => {
    downloaded.length = 0;
    const fetch = localAssetFetch(dir, fallback, () => undefined);
    for (const name of ["missing.zip", "tool_linux_arm64.tar.gz", "..", "%2e%2e", ""]) {
      const response = await fetch(`${RELEASE}/${name}`);
      assert.equal(await response.text(), "from the network", name);
    }
    assert.equal(downloaded.length, 5);
  });
});
