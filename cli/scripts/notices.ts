import path from "node:path";
import { z } from "zod";

// Licences the published package may carry inside its bundles (DESIGN.md §18.1)
export const ALLOWED_LICENCES: ReadonlySet<string> = new Set([
  "MIT",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "BlueOak-1.0.0",
  // The SIL Open Font License, for the web app's bundled fonts
  "OFL-1.1",
]);

// Every licence file a package ships, and Apache-2.0's NOTICE, which must travel with the code
const LICENCE_FILE = /^(licen[cs]e|copying|notice)([.-](md|txt|markdown|mit))?$/i;
const NODE_MODULES = "/node_modules/";

export type ModuleKind =
  | { readonly kind: "own" }
  | { readonly kind: "package"; readonly name: string; readonly root: string }
  | { readonly kind: "virtual"; readonly owner: string }
  | { readonly kind: "unknown" };

// Our own stand-ins for third-party modules the bundle leaves out
export const STUB_PREFIX = "\0patchit-stub:";
// Bundler helpers are virtual modules ("\0rolldown/runtime.js") owned by the bundler package
const VIRTUAL_OWNERS: Readonly<Record<string, string>> = { rolldown: "rolldown", vite: "vite" };

export function classifyModule(id: string, workspace: string): ModuleKind {
  if (id.startsWith(STUB_PREFIX)) return { kind: "own" };
  if (id.startsWith("\0")) {
    const owner = VIRTUAL_OWNERS[id.slice(1).split("/")[0] ?? ""];
    return owner === undefined ? { kind: "unknown" } : { kind: "virtual", owner };
  }
  const file = id.split("?")[0]?.replaceAll("\\", "/") ?? "";
  const at = file.lastIndexOf(NODE_MODULES);
  if (at >= 0) {
    const parts = file.slice(at + NODE_MODULES.length).split("/");
    const scoped = parts[0]?.startsWith("@") === true;
    const name = (scoped ? parts.slice(0, 2) : parts.slice(0, 1)).join("/");
    if (name === "" || name.startsWith(".") || (scoped && parts.length < 3)) {
      return { kind: "unknown" };
    }
    return { kind: "package", name, root: `${file.slice(0, at)}${NODE_MODULES}${name}` };
  }
  const relative = path.posix.relative(workspace.replaceAll("\\", "/"), file);
  const inside = relative !== "" && !relative.startsWith("..") && !path.posix.isAbsolute(relative);
  return inside ? { kind: "own" } : { kind: "unknown" };
}

export type NoticeFs = {
  readonly readText: (file: string) => Promise<string>;
  readonly list: (dir: string) => Promise<string[]>;
};

export type BundledPackage = {
  readonly name: string;
  readonly version: string;
  readonly licence: string;
  readonly text: string;
  readonly usedIn: readonly string[];
};

export type Collected =
  | { ok: true; packages: BundledPackage[] }
  | { ok: false; problems: string[] };

const manifest = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  license: z.string().optional(),
});

async function readPackage(root: string, fs: NoticeFs): Promise<BundledPackage | string> {
  let parsed: z.infer<typeof manifest>;
  try {
    parsed = manifest.parse(JSON.parse(await fs.readText(`${root}/package.json`)));
  } catch {
    return `${root}: no readable package.json`;
  }
  const label = `${parsed.name}@${parsed.version}`;
  const licence = parsed.license ?? "";
  if (!ALLOWED_LICENCES.has(licence)) return `${label}: licence "${licence}" isn't allowed`;
  const files = (await fs.list(root).catch(() => [])).filter((f) => LICENCE_FILE.test(f)).sort();
  if (files.length === 0) return `${label}: no licence file`;
  const texts: string[] = [];
  for (const file of files) {
    const text = (await fs.readText(`${root}/${file}`)).replaceAll("\r\n", "\n").trim();
    if (text === "") return `${label}: empty licence file ${file}`;
    texts.push(files.length === 1 ? text : `${file}:\n\n${text}`);
  }
  return {
    name: parsed.name,
    version: parsed.version,
    licence,
    text: texts.join("\n\n"),
    usedIn: [],
  };
}

export type ModuleGroup = {
  readonly label: string;
  readonly moduleIds: readonly string[];
  // Packages compiled in without a module of their own (Tailwind's CSS imports)
  readonly extraRoots?: readonly string[];
};

// Every third-party package behind the bundles' modules, with its licence text, or what's wrong
export async function collectPackages(
  groups: readonly ModuleGroup[],
  workspace: string,
  ownerRoot: (owner: string) => string,
  fs: NoticeFs,
): Promise<Collected> {
  const problems: string[] = [];
  const roots = new Map<string, Set<string>>();
  const use = (root: string, label: string) => {
    const labels = roots.get(root) ?? new Set<string>();
    labels.add(label);
    roots.set(root, labels);
  };
  for (const group of groups) {
    for (const id of group.moduleIds) {
      const kind = classifyModule(id, workspace);
      if (kind.kind === "package") use(kind.root, group.label);
      else if (kind.kind === "virtual") use(ownerRoot(kind.owner), group.label);
      else if (kind.kind === "unknown") problems.push(`${JSON.stringify(id)}: not a known module`);
    }
    for (const root of group.extraRoots ?? []) use(root.replaceAll("\\", "/"), group.label);
  }
  const found = new Map<string, BundledPackage>();
  for (const [root, labels] of roots) {
    const read = await readPackage(root, fs);
    if (typeof read === "string") {
      problems.push(read);
      continue;
    }
    const key = `${read.name}@${read.version}`;
    const usedIn = new Set([...(found.get(key)?.usedIn ?? []), ...labels]);
    found.set(key, { ...read, usedIn: [...usedIn].sort() });
  }
  if (problems.length > 0) return { ok: false, problems: [...new Set(problems)].sort() };
  const packages = [...found.values()].sort((a, b) =>
    a.name === b.name ? a.version.localeCompare(b.version) : a.name.localeCompare(b.name),
  );
  return { ok: true, packages };
}

export type CopiedCode = {
  readonly name: string;
  readonly version: string;
  readonly licence: string;
  readonly usedIn: readonly string[];
};

const HEADER_RULE = `\n${"-".repeat(72)}\n`;

// Copied-in code's licence file: a header naming this exact version, a rule, then the text as is
export function copiedNotice(copy: CopiedCode, file: string): BundledPackage | string {
  const label = `${copy.name} ${copy.version}`;
  if (!ALLOWED_LICENCES.has(copy.licence))
    return `${label}: licence "${copy.licence}" isn't allowed`;
  const normalised = file.replaceAll("\r\n", "\n");
  const at = normalised.indexOf(HEADER_RULE);
  const text = at < 0 ? "" : normalised.slice(at + HEADER_RULE.length).trim();
  if (!normalised.startsWith(`${label}: `) || text === "") {
    return `${label}: its licence file doesn't name this version above the licence text`;
  }
  return {
    name: copy.name,
    version: copy.version,
    licence: copy.licence,
    text,
    usedIn: [...copy.usedIn],
  };
}

export function renderNotices(product: string, packages: readonly BundledPackage[]): string {
  const rule = "=".repeat(72);
  const head = [
    `${product} bundles the third-party packages below. Each keeps its own licence,`,
    "reproduced in full. @napi-rs/keyring is installed beside it as a normal dependency.",
    "",
    ...packages.map((p) => `- ${p.name} ${p.version} (${p.licence}), in ${p.usedIn.join(", ")}`),
  ];
  const bodies = packages.map((p) =>
    [rule, `${p.name} ${p.version} (${p.licence})`, rule, "", p.text].join("\n"),
  );
  return `${[head.join("\n"), ...bodies].join("\n\n")}\n`;
}
