import { gzipSync } from "node:zlib";

// Hand-made ustar archives, so tests can build entries real tools refuse to write
export type TarItem = {
  name: string;
  data?: Buffer | string;
  type?: string;
  linkname?: string;
  size?: number;
  pax?: Record<string, string>;
};

export function makeTar(items: TarItem[]): Buffer {
  const parts: Buffer[] = [];
  for (const item of items) {
    if (item.pax !== undefined) {
      const body = paxBody(item.pax);
      parts.push(header("PaxHeader", body.length, "x"), padded(body));
    }
    const data = Buffer.from(item.data ?? "");
    parts.push(header(item.name, item.size ?? data.length, item.type ?? "0", item.linkname));
    parts.push(padded(data));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

export function makeTarGz(items: TarItem[]): Buffer {
  return gzipSync(makeTar(items));
}

function header(name: string, size: number, type: string, linkname?: string): Buffer {
  const block = Buffer.alloc(512);
  block.write(name, 0, 100, "utf8");
  octal(block, 0o755, 100, 8);
  octal(block, 0, 108, 8);
  octal(block, 0, 116, 8);
  octal(block, size, 124, 12);
  octal(block, 0, 136, 12);
  block.fill(0x20, 148, 156);
  block.write(type, 156, 1, "latin1");
  if (linkname !== undefined) block.write(linkname, 157, 100, "utf8");
  block.write("ustar\u000000", 257, 8, "latin1");
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, "0")}\u0000 `, 148, 8, "latin1");
  return block;
}

function octal(block: Buffer, value: number, offset: number, length: number): void {
  block.write(`${value.toString(8).padStart(length - 1, "0")}\u0000`, offset, length, "latin1");
}

function padded(data: Buffer): Buffer {
  const rest = data.length % 512;
  return rest === 0 ? data : Buffer.concat([data, Buffer.alloc(512 - rest)]);
}

// A pax record is "<length> key=value\n", where the length counts itself
function paxBody(fields: Record<string, string>): Buffer {
  const records = Object.entries(fields).map(([key, value]) => {
    const tail = ` ${key}=${value}\n`;
    let length = Buffer.byteLength(tail) + 1;
    while (String(length).length + Buffer.byteLength(tail) !== length) length++;
    return `${length}${tail}`;
  });
  return Buffer.from(records.join(""), "utf8");
}
