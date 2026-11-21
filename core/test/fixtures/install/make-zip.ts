import { crc32, deflateRawSync } from "node:zlib";

type Sizes = { crc: number; compressedSize: number; size: number };

// Hand-made zips; every field can be overridden to build hostile archives
export type ZipItem = {
  name: string;
  data?: Buffer | string;
  method?: number;
  flags?: number;
  madeBy?: number;
  externalAttrs?: number;
  descriptor?: boolean;
  diskStart?: number;
  centralExtra?: Buffer;
  localExtra?: Buffer;
  local?: Partial<Sizes & { name: string; method: number; flags: number }>;
  central?: Partial<Sizes & { localOffset: number }>;
  trailer?: Partial<Sizes>;
};

export type ZipOptions = {
  eocd?: Partial<{ disk: number; centralDisk: number; onDisk: number; total: number }>;
  zip64Locator?: boolean;
};

const UNIX_FILE = (3 << 8) | 20;
const REGULAR_755 = 0o100755 << 16;

export function makeZip(items: ZipItem[], options: ZipOptions = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const item of items) {
    const data = Buffer.from(item.data ?? "");
    const method = item.method ?? 8;
    const packed = method === 8 ? deflateRawSync(data) : data;
    const real = { crc: crc32(data), compressedSize: packed.length, size: data.length };
    const flags = (item.flags ?? 0x0800) | (item.descriptor === true ? 0x0008 : 0);
    const name = Buffer.from(item.name, "utf8");
    const localName = Buffer.from(item.local?.name ?? item.name, "utf8");
    const localExtra = item.localExtra ?? Buffer.alloc(0);
    const localSizes = item.descriptor === true ? { crc: 0, compressedSize: 0, size: 0 } : real;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(item.local?.flags ?? flags, 6);
    local.writeUInt16LE(item.local?.method ?? method, 8);
    writeSizes(local, 14, { ...localSizes, ...item.local });
    local.writeUInt16LE(localName.length, 26);
    local.writeUInt16LE(localExtra.length, 28);
    const parts = [local, localName, localExtra, packed];
    if (item.descriptor === true) {
      const trailer = Buffer.alloc(16);
      trailer.writeUInt32LE(0x08074b50, 0);
      writeSizes(trailer, 4, { ...real, ...item.trailer });
      parts.push(trailer);
    }
    const record = Buffer.concat(parts);
    locals.push(record);

    const centralExtra = item.centralExtra ?? Buffer.alloc(0);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(item.madeBy ?? UNIX_FILE, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    writeSizes(central, 16, { ...real, ...item.central });
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(centralExtra.length, 30);
    central.writeUInt16LE(item.diskStart ?? 0, 34);
    central.writeUInt32LE((item.externalAttrs ?? REGULAR_755) >>> 0, 38);
    central.writeUInt32LE(item.central?.localOffset ?? offset, 42);
    centrals.push(Buffer.concat([central, name, centralExtra]));
    offset += record.length;
  }
  const directory = Buffer.concat(centrals);
  const tail: Buffer[] = [];
  if (options.zip64Locator === true) {
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    tail.push(locator);
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(options.eocd?.disk ?? 0, 4);
  eocd.writeUInt16LE(options.eocd?.centralDisk ?? 0, 6);
  eocd.writeUInt16LE(options.eocd?.onDisk ?? items.length, 8);
  eocd.writeUInt16LE(options.eocd?.total ?? items.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, ...tail, eocd]);
}

function writeSizes(block: Buffer, at: number, sizes: Sizes): void {
  block.writeUInt32LE(sizes.crc >>> 0, at);
  block.writeUInt32LE(sizes.compressedSize >>> 0, at + 4);
  block.writeUInt32LE(sizes.size >>> 0, at + 8);
}

export function zip64Extra(): Buffer {
  const extra = Buffer.alloc(20);
  extra.writeUInt16LE(0x0001, 0);
  extra.writeUInt16LE(16, 2);
  return extra;
}
