import { copyFile, mkdir, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Plugin as BundlerPlugin, rolldown } from "rolldown";
import { type Plugin, build as viteBuild } from "vite";
import { z } from "zod";
import {
  collectPackages,
  copiedNotice,
  type NoticeFs,
  renderNotices,
  STUB_PREFIX,
} from "./notices.ts";

const CLI = fileURLToPath(new URL("..", import.meta.url));
const ROOT = path.join(CLI, "..");
const WEB = path.join(ROOT, "web");
const DIST = path.join(CLI, "dist");
// The one dependency left out of the bundle: it loads a native module per platform
const EXTERNAL = ["@napi-rs/keyring"];
// Copied in by shadcn/ui's CLI, not installed: web/src/components/ui and web/src/shadcn.css
const SHADCN = { name: "shadcn/ui", version: "4.23.0", licence: "MIT", usedIn: ["web"] };
const SHADCN_LICENCE = path.join(WEB, "src", "components", "ui", "LICENSE.txt");

const cliPackage = z.object({
  name: z.literal("patchit-cli"),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  dependencies: z.record(z.string(), z.string()),
});

function fail(lines: readonly string[]): never {
  for (const line of lines) process.stderr.write(`${line}\n`);
  process.exit(1);
}

// The Anthropic SDK imports standardwebhooks (no licence file; its hash code is Unlicense) only
// for webhooks.unwrap(), which patchit never calls, so the bundle gets a stub that throws
const STUB = `${STUB_PREFIX}standardwebhooks`;
const webhookStub: BundlerPlugin = {
  name: "patchit-webhook-stub",
  resolveId: (id) => (id === "standardwebhooks" ? STUB : null),
  load: (id) =>
    id === STUB
      ? 'export class Webhook { constructor() { throw new Error("patchit verifies no webhooks."); } }'
      : null,
};

// The server, core and their pure-JS dependencies in one ESM file, with no source maps
async function bundleServer(version: string): Promise<string[]> {
  const bundle = await rolldown({
    input: path.join(CLI, "src", "main.ts"),
    platform: "node",
    cwd: CLI,
    external: EXTERNAL,
    plugins: [webhookStub],
    transform: { define: { PATCHIT_PACKAGE_VERSION: JSON.stringify(version) } },
  });
  const { output } = await bundle.write({
    file: path.join(DIST, "patchit.mjs"),
    format: "esm",
    banner: "#!/usr/bin/env node",
    sourcemap: false,
    codeSplitting: false,
  });
  await bundle.close();
  return output.flatMap((item) => (item.type === "chunk" ? item.moduleIds : []));
}

// Docker builds only: the image's scanner installer, outside the package's files (DESIGN.md §18.4)
async function bundleDockerInstaller(version: string): Promise<void> {
  const bundle = await rolldown({
    input: path.join(CLI, "scripts", "docker-scanners.ts"),
    platform: "node",
    cwd: CLI,
    transform: { define: { PATCHIT_PACKAGE_VERSION: JSON.stringify(version) } },
  });
  await bundle.write({
    file: path.join(DIST, "docker", "install-scanners.mjs"),
    format: "esm",
    sourcemap: false,
    codeSplitting: false,
  });
  await bundle.close();
}

// The SPA, built again here so the notices list exactly the modules that ship
async function bundleWeb(): Promise<string[]> {
  const ids: string[] = [];
  const collect: Plugin = {
    name: "patchit-module-list",
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle))
        if (item.type === "chunk") ids.push(...item.moduleIds);
    },
  };
  await viteBuild({
    root: WEB,
    configFile: path.join(WEB, "vite.config.ts"),
    mode: "production",
    logLevel: "warn",
    plugins: [collect],
    build: { outDir: path.join(DIST, "web"), emptyOutDir: true, sourcemap: false },
  });
  return ids;
}

// Tailwind compiles these stylesheet imports itself, so they never appear as modules
async function cssPackageRoots(): Promise<string[]> {
  const css = await readFile(path.join(WEB, "src", "index.css"), "utf8");
  const names = [...css.matchAll(/^@import "([^"./][^"]*)";$/gm)].flatMap((m) => m[1] ?? []);
  return Promise.all(names.map((name) => realpath(path.join(WEB, "node_modules", name))));
}

const realFs: NoticeFs = {
  readText: (file) => readFile(file, "utf8"),
  list: (dir) => readdir(dir),
};

async function main(): Promise<void> {
  const manifest = cliPackage.parse(
    JSON.parse(await readFile(path.join(CLI, "package.json"), "utf8")),
  );
  const deps = Object.keys(manifest.dependencies);
  if (deps.join() !== EXTERNAL.join()) fail([`dependencies must be exactly ${EXTERNAL.join()}`]);
  const licence = await readFile(path.join(CLI, "LICENSE"), "utf8");
  if (licence !== (await readFile(path.join(ROOT, "LICENSE"), "utf8"))) {
    fail(["cli/LICENSE must be the same as the repository's LICENSE"]);
  }

  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });
  const serverIds = await bundleServer(manifest.version);
  const webIds = await bundleWeb();
  await bundleDockerInstaller(manifest.version);
  // The fake API client is for vite --mode fake only; it must never ship
  const fake = webIds.filter((id) => id.replaceAll("\\", "/").includes("/src/api/fake/"));
  if (fake.length > 0) fail(["the web build includes the fake API client"]);
  await copyFile(
    path.join(ROOT, "core", "src", "scanners", "pins.json"),
    path.join(DIST, "pins.json"),
  );

  const owners = new Map<string, string>();
  for (const name of ["rolldown", "vite"]) {
    owners.set(name, await realpath(path.join(CLI, "node_modules", name)));
  }
  const owner = (name: string) => owners.get(name) ?? name;
  const collected = await collectPackages(
    [
      { label: "server", moduleIds: serverIds },
      { label: "web", moduleIds: webIds, extraRoots: await cssPackageRoots() },
    ],
    ROOT,
    owner,
    realFs,
  );
  if (!collected.ok) fail(["Third-party notices can't be written:", ...collected.problems]);
  const shadcn = copiedNotice(SHADCN, await readFile(SHADCN_LICENCE, "utf8"));
  if (typeof shadcn === "string") fail(["Third-party notices can't be written:", shadcn]);
  const packages = [...collected.packages, shadcn].sort((a, b) => a.name.localeCompare(b.name));
  const notices = renderNotices(`${manifest.name} ${manifest.version}`, packages);
  await writeFile(path.join(DIST, "THIRD-PARTY-NOTICES.txt"), notices);
  process.stdout.write(
    `Built ${manifest.name} ${manifest.version}: ${packages.length} bundled packages.\n`,
  );
}

await main();
