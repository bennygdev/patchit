import { type Failure, fail, quote } from "./failure.ts";

export type ZipEntry = {
  name: string;
  nameBytes: Buffer;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
  madeBy: number;
  externalAttrs: number;
  dataStart: number;
  dataEnd: number;
};

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const DESCRIPTOR_SIG = 0x08074b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EXTRA = 0x0001;
const EOCD_SIZE = 22;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 0xffff;

const FLAG_DESCRIPTOR = 0x0008;
const FLAG_UTF8 = 0x0800;
// Traditional encryption, strong encryption, and a masked (encrypted) central directory
const FLAG_ENCRYPTED = 0x0001 | 0x0040 | 0x2000;
const METHOD_AES = 99;
export const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

type Directory = { ok: true; entries: ZipEntry[] } | Failure;

// DESIGN.md §4.4: a minimal central-directory reader; ZIP64, encryption and multi-disk are refused
export function readZipDirectory(zip: Buffer): Directory {
  const eocd = findEocd(zip);
  if (eocd < 0) return fail("bad_archive", "The archive isn't a zip.");
  const disk = zip.readUInt16LE(eocd + 4);
  const centralDisk = zip.readUInt16LE(eocd + 6);
  const onDisk = zip.readUInt16LE(eocd + 8);
  const total = zip.readUInt16LE(eocd + 10);
  const centralSize = zip.readUInt32LE(eocd + 12);
  const centralOffset = zip.readUInt32LE(eocd + 16);
  const saturated = [disk, centralDisk, onDisk, total].includes(0xffff);
  const locator = eocd >= 20 && zip.readUInt32LE(eocd - 20) === ZIP64_LOCATOR_SIG;
  if (saturated || locator || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    return unsupported("ZIP64 archives aren't supported.");
  }
  if (disk !== 0 || centralDisk !== 0 || onDisk !== total) {
    return unsupported("Archives split across disks aren't supported.");
  }
  if (centralOffset + centralSize !== eocd) return corrupt("the central directory is misplaced");

  const entries: ZipEntry[] = [];
  let at = centralOffset;
  for (let i = 0; i < total; i++) {
    const entry = readCentral(zip, at, centralOffset, eocd);
    if (!entry.ok) return entry;
    const local = checkLocal(zip, entry.value, centralOffset);
    if (!local.ok) return local;
    entries.push({ ...entry.value, dataStart: local.dataStart, dataEnd: local.dataEnd });
    at = entry.next;
  }
  if (at !== eocd) return corrupt("the central directory has extra bytes");
  return checkNoOverlap(entries);
}

function findEocd(zip: Buffer): number {
  const lowest = Math.max(0, zip.length - EOCD_SIZE - MAX_COMMENT);
  for (let at = zip.length - EOCD_SIZE; at >= lowest; at--) {
    if (zip.readUInt32LE(at) !== EOCD_SIG) continue;
    if (at + EOCD_SIZE + zip.readUInt16LE(at + 20) === zip.length) return at;
  }
  return -1;
}

type CentralRecord = Omit<ZipEntry, "dataStart" | "dataEnd">;
type Central = { ok: true; value: CentralRecord; next: number } | Failure;

function readCentral(zip: Buffer, at: number, centralOffset: number, end: number): Central {
  if (at + CENTRAL_SIZE > end || zip.readUInt32LE(at) !== CENTRAL_SIG) {
    return corrupt("a central directory record is broken");
  }
  const nameLength = zip.readUInt16LE(at + 28);
  const extraLength = zip.readUInt16LE(at + 30);
  const next = at + CENTRAL_SIZE + nameLength + extraLength + zip.readUInt16LE(at + 32);
  if (next > end) return corrupt("a central directory record overruns");
  const flags = zip.readUInt16LE(at + 8);
  const method = zip.readUInt16LE(at + 10);
  const nameBytes = zip.subarray(at + CENTRAL_SIZE, at + CENTRAL_SIZE + nameLength);
  const extra = zip.subarray(
    at + CENTRAL_SIZE + nameLength,
    at + CENTRAL_SIZE + nameLength + extraLength,
  );
  const value = {
    name: nameBytes.toString((flags & FLAG_UTF8) !== 0 ? "utf8" : "latin1"),
    nameBytes,
    flags,
    method,
    crc: zip.readUInt32LE(at + 16),
    compressedSize: zip.readUInt32LE(at + 20),
    size: zip.readUInt32LE(at + 24),
    localOffset: zip.readUInt32LE(at + 42),
    madeBy: zip.readUInt16LE(at + 4),
    externalAttrs: zip.readUInt32LE(at + 38),
  };
  const zip64 = hasZip64Extra(extra);
  const sizes = [value.compressedSize, value.size, value.localOffset];
  if (zip64 === null) return corrupt(`the extra field of ${quote(value.name)} is broken`);
  if (zip64 || sizes.includes(0xffffffff)) return unsupported("ZIP64 archives aren't supported.");
  if (zip.readUInt16LE(at + 34) !== 0) {
    return unsupported("Archives split across disks aren't supported.");
  }
  if ((flags & FLAG_ENCRYPTED) !== 0 || method === METHOD_AES) {
    return unsupported("Encrypted archives aren't supported.");
  }
  if (method !== METHOD_STORED && method !== METHOD_DEFLATE) {
    return unsupported(`Compression method ${method} isn't supported.`);
  }
  if (value.localOffset >= centralOffset) return corrupt("an entry starts inside the directory");
  return { ok: true, value, next };
}

// Returns true for a ZIP64 field, false for none, and null when the fields overrun
function hasZip64Extra(extra: Buffer): boolean | null {
  let at = 0;
  while (at < extra.length) {
    if (at + 4 > extra.length) return null;
    if (extra.readUInt16LE(at) === ZIP64_EXTRA) return true;
    at += 4 + extra.readUInt16LE(at + 2);
  }
  return at === extra.length ? false : null;
}

type Local = { ok: true; dataStart: number; dataEnd: number } | Failure;

// DESIGN.md §4.4: the local header must agree with the central directory, or the zip is refused
function checkLocal(zip: Buffer, entry: CentralRecord, limit: number): Local {
  const at = entry.localOffset;
  const mismatch = fail("header_mismatch", `The local header of ${quote(entry.name)} disagrees.`);
  if (at + LOCAL_SIZE > limit || zip.readUInt32LE(at) !== LOCAL_SIG) return mismatch;
  const nameLength = zip.readUInt16LE(at + 26);
  const extraLength = zip.readUInt16LE(at + 28);
  const nameStart = at + LOCAL_SIZE;
  const dataStart = nameStart + nameLength + extraLength;
  let dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > limit) return corrupt(`the data of ${quote(entry.name)} overruns`);
  const zip64 = hasZip64Extra(zip.subarray(nameStart + nameLength, dataStart));
  if (zip64 === null) return corrupt(`the extra field of ${quote(entry.name)} is broken`);
  if (zip64) return unsupported("ZIP64 archives aren't supported.");
  const sameName = zip.subarray(nameStart, nameStart + nameLength).equals(entry.nameBytes);
  const flags = zip.readUInt16LE(at + 6);
  if (!sameName || flags !== entry.flags || zip.readUInt16LE(at + 8) !== entry.method) {
    return mismatch;
  }

  const expected = [entry.crc, entry.compressedSize, entry.size];
  const local = [zip.readUInt32LE(at + 14), zip.readUInt32LE(at + 18), zip.readUInt32LE(at + 22)];
  if ((flags & FLAG_DESCRIPTOR) === 0) {
    return sameValues(local, expected) ? { ok: true, dataStart, dataEnd } : mismatch;
  }
  // With a data descriptor the local values are zero and the real ones follow the data
  if (!local.every((value, i) => value === 0 || value === expected[i])) return mismatch;
  let descriptor = dataEnd;
  if (descriptor + 4 <= limit && zip.readUInt32LE(descriptor) === DESCRIPTOR_SIG) descriptor += 4;
  if (descriptor + 12 > limit) return mismatch;
  const trailing = [0, 4, 8].map((offset) => zip.readUInt32LE(descriptor + offset));
  if (!sameValues(trailing, expected)) return mismatch;
  dataEnd = descriptor + 12;
  return { ok: true, dataStart, dataEnd };
}

function sameValues(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

// Entries sharing bytes are a zip-bomb trick; each record must own its own range
function checkNoOverlap(entries: ZipEntry[]): Directory {
  const sorted = [...entries].sort((a, b) => a.localOffset - b.localOffset);
  for (let i = 1; i < sorted.length; i++) {
    const previous = sorted[i - 1];
    const current = sorted[i];
    if (previous && current && current.localOffset < previous.dataEnd) {
      return corrupt("two entries overlap");
    }
  }
  return { ok: true, entries };
}

function corrupt(what: string): Failure {
  return fail("bad_archive", `The archive is corrupt: ${what}.`);
}

function unsupported(message: string): Failure {
  return fail("unsupported_archive", message);
}
