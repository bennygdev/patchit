// Checks a prompt's structure the way a strict reader would: blocks open and close on their own
// lines, never nest, and no data block holds text a model could read as a fence
const NAMES =
  "rules|findings|target|untrusted-advisory|untrusted-file|untrusted-analysis|steps|checks|report";
const OPEN = new RegExp(`^<(${NAMES})( [^\\n]*)?>$`);
const CLOSE = new RegExp(`^</(${NAMES})>$`);
const DATA = new Set([
  "findings",
  "target",
  "untrusted-advisory",
  "untrusted-file",
  "untrusted-analysis",
]);

// `tag` is where the opening line starts (its attributes are data too), `start` where the body does
export type Block = {
  name: string;
  open: string;
  tag: number;
  start: number;
  end: number;
  body: string;
};

export function blocksOf(markdown: string): Block[] {
  const blocks: Block[] = [];
  let open: { name: string; line: string; tag: number; start: number } | null = null;
  let offset = 0;
  for (const line of markdown.split("\n")) {
    const opening = OPEN.exec(line);
    const closing = CLOSE.exec(line);
    if (open === null) {
      if (closing !== null) throw new Error(`a closing tag outside any block: ${line}`);
      if (opening !== null) {
        open = { name: opening[1] ?? "", line, tag: offset, start: offset + line.length + 1 };
      }
    } else if (opening !== null) {
      throw new Error(`a block opens inside <${open.name}>: ${line}`);
    } else if (closing !== null) {
      if (closing[1] !== open.name) throw new Error(`<${open.name}> closed by ${line}`);
      blocks.push({
        name: open.name,
        open: open.line,
        tag: open.tag,
        start: open.start,
        end: offset,
        body: markdown.slice(open.start, Math.max(open.start, offset - 1)),
      });
      open = null;
    }
    offset += line.length + 1;
  }
  if (open !== null) throw new Error(`<${open.name}> never closes`);
  return blocks;
}

const LOOK_ALIKE_BRACKETS = [0xfe64, 0x2039, 0x3008, 0x27e8, 0x2329].map((c) =>
  String.fromCodePoint(c),
);

export function folded(text: string): string {
  let out = text.normalize("NFKC").toLowerCase().normalize("NFD");
  out = out.replace(/[\p{M}\p{Cf}]/gu, "");
  for (const b of LOOK_ALIKE_BRACKETS) out = out.replaceAll(b, "<");
  return out;
}

const FENCE = /<\s*[/\\]?\s*(rules|findings|target|steps|checks|report|untrusted)/;

export function dataBlocks(markdown: string): Block[] {
  return blocksOf(markdown).filter((b) => DATA.has(b.name));
}

export function assertSealed(markdown: string): void {
  for (const b of dataBlocks(markdown)) {
    const hit = FENCE.exec(folded(b.body));
    if (hit !== null) throw new Error(`fence-like text inside <${b.name}>: ${hit[0]}`);
  }
}

// Every occurrence of the text sits inside a data block (and there is at least one)
export function onlyInsideData(markdown: string, needle: string): boolean {
  const spans = dataBlocks(markdown);
  let at = markdown.indexOf(needle);
  if (at < 0) return false;
  while (at >= 0) {
    const i = at;
    if (!spans.some((s) => i >= s.tag && i + needle.length <= s.end)) return false;
    at = markdown.indexOf(needle, at + 1);
  }
  return true;
}

export function blockBody(markdown: string, name: string): string {
  return blocksOf(markdown)
    .filter((b) => b.name === name)
    .map((b) => b.body)
    .join("\n");
}

export function outsideData(markdown: string): string {
  let out = "";
  let from = 0;
  for (const b of dataBlocks(markdown)) {
    out += markdown.slice(from, b.tag);
    from = b.end;
  }
  return out + markdown.slice(from);
}

export const cp = (...codes: number[]): string => String.fromCodePoint(...codes);

export const fullWidth = (text: string): string =>
  [...text]
    .map((c) => {
      const n = c.codePointAt(0) ?? 0;
      return n > 0x20 && n < 0x7f ? cp(n + 0xfee0) : c;
    })
    .join("");
