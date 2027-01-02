import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { makeTar, makeTarGz, type TarItem } from "../../../test/fixtures/install/make-tar.ts";
import { extractTarGzEntry } from "./extract-tar.ts";

const BINARY = Buffer.from("#!fake zizmor binary\n".repeat(50));
const CAP = 1024 * 1024;
const extract = (items: TarItem[], cap = CAP) => extractTarGzEntry(makeTarGz(items), "zizmor", cap);

async function refusedWith(items: TarItem[], code: string, label: string): Promise<void> {
  const result = await extract(items);
  assert.equal(result.ok ? "ok" : result.code, code, label);
}

test("extracts only the pinned entry and skips the rest", async () => {
  const result = await extract([
    { name: "LICENSE", data: "MIT" },
    { name: "docs/", type: "5" },
    { name: "docs/README.md", data: "read me" },
    { name: "zizmor", data: BINARY },
    { name: "NOTICE", data: "not part of it" },
  ]);
  assert.ok(result.ok);
  assert.deepEqual(result.bytes, BINARY);
  const dotted = await extract([{ name: "./zizmor", data: BINARY }]);
  assert.ok(dotted.ok);
  assert.deepEqual(dotted.bytes, BINARY);
});

test("refuses the whole archive for any traversing entry, even one never extracted", async () => {
  const names = [
    "../zizmor",
    "a/../../evil",
    "/etc/evil",
    "C:/evil",
    "c:evil",
    "a\\evil",
    "..\\evil",
  ];
  for (const name of names) {
    await refusedWith(
      [
        { name, data: "x" },
        { name: "zizmor", data: BINARY },
      ],
      "unsafe_entry",
      name,
    );
  }
  // A pax header can override the path node-tar reports
  const pax: TarItem = { name: "safe", data: "x", pax: { path: "../../evil" } };
  await refusedWith([pax, { name: "zizmor", data: BINARY }], "unsafe_entry", "pax path");
  const slashes: TarItem = { name: "safe", data: "x", pax: { path: "a\\zizmor" } };
  await refusedWith([slashes, { name: "zizmor", data: BINARY }], "unsafe_entry", "pax backslash");
});

test("refuses links, devices and unknown entry types", async () => {
  const hostile: [string, TarItem][] = [
    ["symlink", { name: "evil", type: "2", linkname: "/etc/passwd" }],
    ["symlink as the pinned entry", { name: "zizmor", type: "2", linkname: "/bin/sh" }],
    ["hard link", { name: "evil", type: "1", linkname: "zizmor" }],
    ["character device", { name: "evil", type: "3" }],
    ["block device", { name: "evil", type: "4" }],
    ["fifo", { name: "evil", type: "6" }],
    ["sparse file", { name: "evil", type: "S", data: "x" }],
    ["unknown type", { name: "evil", type: "Z" }],
  ];
  for (const [label, item] of hostile) {
    await refusedWith([{ name: "zizmor", data: BINARY }, item], "unsafe_entry", label);
  }
});

test("refuses a missing, duplicated or non-file pinned entry", async () => {
  await refusedWith([{ name: "LICENSE", data: "MIT" }], "entry_missing", "missing");
  await refusedWith([{ name: "bin/zizmor", data: BINARY }], "entry_missing", "nested");
  const twice: TarItem[] = [
    { name: "zizmor", data: BINARY },
    { name: "zizmor", data: "second" },
  ];
  await refusedWith(twice, "entry_duplicate", "twice");
  const dotted: TarItem[] = [
    { name: "zizmor", data: BINARY },
    { name: "./zizmor", data: "second" },
  ];
  await refusedWith(dotted, "entry_duplicate", "dotted twice");
  await refusedWith([{ name: "zizmor/", type: "5" }], "entry_not_file", "directory");
});

test("caps the whole decompressed stream, skipped entries included", async () => {
  const big = Buffer.alloc(200 * 1024);
  const pinnedTooBig = await extract([{ name: "zizmor", data: big }], 100 * 1024);
  assert.equal(pinnedTooBig.ok ? "ok" : pinnedTooBig.code, "too_large");
  const readmeTooBig = await extract(
    [
      { name: "README.md", data: big },
      { name: "zizmor", data: BINARY },
    ],
    100 * 1024,
  );
  assert.equal(readmeTooBig.ok ? "ok" : readmeTooBig.code, "too_large");
});

test("refuses archives that aren't clean tar.gz", async () => {
  const tar = makeTar([{ name: "zizmor", data: BINARY }]);
  const cases: [string, Buffer][] = [
    ["plain tar", tar],
    ["double gzip", gzipSync(gzipSync(tar))],
    ["corrupt gzip", gzipSync(tar).subarray(0, 40)],
    ["truncated tar", gzipSync(tar.subarray(0, 700))],
    [
      "pax header over 1 MB",
      gzipSync(makeTar([{ name: "x", type: "x", data: Buffer.alloc(1024 * 1024 + 1, 0x20) }])),
    ],
    ["bad header checksum", gzipSync(Buffer.concat([Buffer.from("x"), tar.subarray(1)]))],
  ];
  for (const [label, archive] of cases) {
    const result = await extractTarGzEntry(archive, "zizmor", 2 * CAP);
    assert.equal(result.ok ? "ok" : result.code, "bad_archive", label);
  }
});
