import assert from "node:assert/strict";
import { test } from "node:test";
import {
  makeZip,
  type ZipItem,
  type ZipOptions,
  zip64Extra,
} from "../../../test/fixtures/install/make-zip.ts";
import { extractZipEntry } from "./extract-zip.ts";

const BINARY = Buffer.from("MZ fake betterleaks binary\n".repeat(80));
const CAP = 1024 * 1024;
const pinned = (item: Partial<ZipItem> = {}): ZipItem => ({
  name: "betterleaks.exe",
  data: BINARY,
  ...item,
});

function codeOf(items: ZipItem[], options?: ZipOptions, cap = CAP): string {
  const result = extractZipEntry(makeZip(items, options), "betterleaks.exe", cap);
  return result.ok ? "ok" : result.code;
}

test("extracts the pinned entry: deflate, stored, data descriptors and DOS-made zips", () => {
  const variants: [string, ZipItem[]][] = [
    ["deflate", [{ name: "LICENSE", data: "MIT" }, pinned()]],
    ["stored", [pinned({ method: 0 })]],
    [
      "descriptor, as Go writes them",
      [{ name: "README.md", descriptor: true }, pinned({ descriptor: true })],
    ],
    ["made on Windows", [pinned({ madeBy: 63, externalAttrs: 0x20 })]],
    ["with folders", [{ name: "docs/", data: "" }, { name: "docs/a.md", data: "a" }, pinned()]],
  ];
  for (const [label, items] of variants) {
    const result = extractZipEntry(makeZip(items), "betterleaks.exe", CAP);
    assert.ok(result.ok, label);
    assert.deepEqual(result.bytes, BINARY, label);
  }
});

test("refuses the whole archive for any traversing entry", () => {
  const names = ["../evil", "a/../../evil", "/evil", "C:/evil", "C:evil", "a\\evil", "..\\evil"];
  for (const name of names) {
    assert.equal(codeOf([{ name, data: "x" }, pinned()]), "unsafe_entry", name);
  }
});

test("refuses symlinks and devices recorded in Unix modes", () => {
  const modes: [string, number][] = [
    ["symlink", 0o120777],
    ["character device", 0o020644],
    ["block device", 0o060644],
    ["fifo", 0o010644],
    ["socket", 0o140644],
  ];
  for (const [label, mode] of modes) {
    assert.equal(
      codeOf([pinned(), { name: "evil", externalAttrs: mode << 16 }]),
      "unsafe_entry",
      label,
    );
    assert.equal(
      codeOf([pinned({ externalAttrs: mode << 16 })]),
      "unsafe_entry",
      `${label} pinned`,
    );
  }
});

test("refuses a missing, duplicated or non-file pinned entry", () => {
  assert.equal(codeOf([{ name: "LICENSE", data: "MIT" }]), "entry_missing");
  assert.equal(codeOf([pinned(), pinned({ data: "second" })]), "entry_duplicate");
  assert.equal(codeOf([pinned(), pinned({ name: "./betterleaks.exe" })]), "entry_duplicate");
  assert.equal(codeOf([{ name: "betterleaks.exe/", data: "" }]), "entry_not_file");
  assert.equal(codeOf([pinned({ externalAttrs: 0o040755 << 16 })]), "entry_not_file");
  assert.equal(codeOf([pinned({ madeBy: 0, externalAttrs: 0x10 })]), "entry_not_file");
});

test("refuses ZIP64, encrypted and multi-disk archives", () => {
  const cases: [string, ZipItem[], ZipOptions?][] = [
    ["ZIP64 extra in the directory", [pinned({ centralExtra: zip64Extra() })]],
    ["ZIP64 extra in the local header", [pinned({ localExtra: zip64Extra() })]],
    ["ZIP64 size marker", [pinned({ central: { size: 0xffffffff }, local: { size: 0xffffffff } })]],
    ["ZIP64 locator", [pinned()], { zip64Locator: true }],
    ["ZIP64 entry count", [pinned()], { eocd: { total: 0xffff, onDisk: 0xffff } }],
    ["encrypted", [pinned({ flags: 0x0001 })]],
    ["strong encryption", [pinned({ flags: 0x0041 })]],
    ["AES", [pinned({ method: 99 })]],
    ["other disk", [pinned()], { eocd: { disk: 1 } }],
    ["directory on another disk", [pinned()], { eocd: { centralDisk: 1 } }],
    ["entries on several disks", [pinned(), { name: "LICENSE" }], { eocd: { onDisk: 1 } }],
    ["entry on another disk", [pinned({ diskStart: 1 })]],
    ["bzip2", [pinned({ method: 12 })]],
  ];
  for (const [label, items, options] of cases) {
    assert.equal(codeOf(items, options), "unsupported_archive", label);
  }
});

test("refuses a local header that disagrees with the central directory", () => {
  const cases: [string, Partial<ZipItem>][] = [
    ["name", { local: { name: "betterleaks.ex_" } }],
    ["method", { local: { method: 0 } }],
    ["flags", { local: { flags: 0 } }],
    ["crc", { local: { crc: 1 } }],
    ["compressed size", { local: { compressedSize: 1 } }],
    ["size", { local: { size: 1 } }],
    ["descriptor crc", { descriptor: true, trailer: { crc: 1 } }],
    ["descriptor size", { descriptor: true, trailer: { size: 1 } }],
    ["descriptor with other local sizes", { descriptor: true, local: { size: 5 } }],
  ];
  for (const [label, item] of cases) {
    assert.equal(codeOf([pinned(item)]), "header_mismatch", label);
  }
  const lies = { size: 10 };
  assert.equal(codeOf([pinned({ central: lies, local: lies })]), "header_mismatch", "lying sizes");
});

test("caps the uncompressed size, whatever the directory says", () => {
  const big = Buffer.alloc(300 * 1024);
  assert.equal(codeOf([pinned({ data: big })], undefined, 100 * 1024), "too_large");
  assert.equal(codeOf([pinned({ data: big, method: 0 })], undefined, 100 * 1024), "too_large");
  const small = { size: 1000 };
  const lying = pinned({ data: big, central: small, local: small });
  assert.equal(codeOf([lying], undefined, 100 * 1024), "too_large");
});

test("refuses bad CRCs, overlapping entries and broken structure", () => {
  assert.equal(codeOf([pinned({ central: { crc: 7 }, local: { crc: 7 } })]), "crc_mismatch");
  const overlap = [
    { name: "LICENSE", data: "MIT" },
    pinned(),
    { name: "LICENSE", central: { localOffset: 0 }, data: "MIT" },
  ];
  assert.equal(codeOf(overlap), "bad_archive", "overlap");
  const zip = makeZip([pinned()]);
  const broken: [string, Buffer][] = [
    ["empty", Buffer.alloc(0)],
    ["not a zip", Buffer.from("hello world, this is not a zip archive")],
    ["trailing bytes", Buffer.concat([zip, Buffer.from("junk")])],
    ["prepended bytes", Buffer.concat([Buffer.from("junk"), zip])],
    ["cut short", zip.subarray(0, zip.length - 30)],
  ];
  for (const [label, archive] of broken) {
    const result = extractZipEntry(archive, "betterleaks.exe", CAP);
    assert.equal(result.ok ? "ok" : result.code, "bad_archive", label);
  }
});
