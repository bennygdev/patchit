import { gzipSync } from "node:zlib";

// Hand-written ustar headers, so tests can build entries node-tar itself would never write
export type TarSpec = {
  path: string;
  // ustar type flag: 0 file, 1 hard link, 2 symlink, 3/4 devices, 5 folder, 6 FIFO, x/g pax
  type?: string;
  body?: Uint8Array | string;
  // Declared size, when it should differ from the body's length
  size?: number;
  linkpath?: string;
  prefix?: string;
  // Pax records written in an "x" header just before this entry
  pax?: Record<string, string>;
  badChecksum?: boolean;
};

const BLOCK = 512;

function bytes(value: Uint8Array | string): Uint8Array {
  return typeof value === "string" ? Buffer.from(value, "utf8") : value;
}

function writeField(block: Buffer, offset: number, length: number, value: string | Uint8Array) {
  const data = bytes(value);
  if (data.length > length) throw new Error(`tar field too long: ${data.length} > ${length}`);
  block.set(data, offset);
}

function octal(value: number, length: number): string {
  return `${value.toString(8).padStart(length - 1, "0")}\0`;
}

export function tarHeader(spec: TarSpec): Buffer {
  const block = Buffer.alloc(BLOCK);
  const body = bytes(spec.body ?? "");
  writeField(block, 0, 100, spec.path);
  writeField(block, 100, 8, octal(spec.type === "5" ? 0o755 : 0o644, 8));
  writeField(block, 108, 8, octal(0, 8));
  writeField(block, 116, 8, octal(0, 8));
  writeField(block, 124, 12, octal(spec.size ?? body.length, 12));
  writeField(block, 136, 12, octal(1_700_000_000, 12));
  writeField(block, 156, 1, spec.type ?? "0");
  writeField(block, 157, 100, spec.linkpath ?? "");
  writeField(block, 257, 8, "ustar\u000000");
  writeField(block, 345, 155, spec.prefix ?? "");
  block.fill(0x20, 148, 156);
  let sum = 0;
  for (const byte of block) sum += byte;
  if (spec.badChecksum) sum += 1;
  writeField(block, 148, 8, `${sum.toString(8).padStart(6, "0")}\0 `);
  return block;
}

function padded(body: Uint8Array): Buffer {
  const size = Math.ceil(body.length / BLOCK) * BLOCK;
  const out = Buffer.alloc(size);
  out.set(body);
  return out;
}

function paxBody(records: Record<string, string>): Buffer {
  const lines = Object.entries(records).map(([key, value]) => {
    const tail = ` ${key}=${value}\n`;
    let length = Buffer.byteLength(tail) + 1;
    while (String(length).length + Buffer.byteLength(tail) !== length) {
      length = String(length).length + Buffer.byteLength(tail);
    }
    return `${length}${tail}`;
  });
  return Buffer.from(lines.join(""), "utf8");
}

export function tarEntry(spec: TarSpec): Buffer {
  const parts: Buffer[] = [];
  if (spec.pax !== undefined) {
    const body = paxBody(spec.pax);
    parts.push(tarHeader({ path: "PaxHeader/entry", type: "x", body }), padded(body));
  }
  const body = bytes(spec.body ?? "");
  parts.push(tarHeader(spec), padded(body));
  return Buffer.concat(parts);
}

export type TarballShape = { gzip?: boolean; end?: boolean; trailing?: Uint8Array };

export function tarball(specs: readonly TarSpec[], shape: TarballShape = {}): Buffer {
  const parts = specs.map(tarEntry);
  if (shape.end !== false) parts.push(Buffer.alloc(BLOCK * 2));
  if (shape.trailing !== undefined) parts.push(Buffer.from(shape.trailing));
  const tar = Buffer.concat(parts);
  return shape.gzip === false ? tar : gzipSync(tar);
}

// GitHub's layout: a pax global header with the commit, then everything under one top folder
export const TOP = "owner-repo-0123abc";

export function githubTarball(specs: readonly TarSpec[], shape: TarballShape = {}): Buffer {
  const global = paxBody({ comment: "0123abcdef0123abcdef0123abcdef0123abcdef" });
  const head: TarSpec[] = [
    { path: "pax_global_header", type: "g", body: global },
    { path: `${TOP}/`, type: "5" },
  ];
  const inside = specs.map((spec) => ({ ...spec, path: `${TOP}/${spec.path}` }));
  return tarball([...head, ...inside], shape);
}
