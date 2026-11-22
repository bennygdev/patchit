import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  classifyModule,
  collectPackages,
  copiedNotice,
  type NoticeFs,
  renderNotices,
  STUB_PREFIX,
} from "./notices.ts";

const WS = "C:\\work\\patchit";
const NM = "C:/work/patchit/node_modules/.pnpm";

function fakeFs(files: Readonly<Record<string, string>>): NoticeFs {
  return {
    readText: async (file) => {
      const text = files[file];
      if (text === undefined) throw new Error("ENOENT");
      return text;
    },
    list: async (dir) =>
      Object.keys(files)
        .filter((f) => f.startsWith(`${dir}/`) && !f.slice(dir.length + 1).includes("/"))
        .map((f) => f.slice(dir.length + 1)),
  };
}

const pkg = (name: string, version: string, license?: string) =>
  JSON.stringify({ name, version, ...(license === undefined ? {} : { license }) });

describe("classifying bundled modules", () => {
  test("finds the package behind pnpm and Windows paths, scoped or not", () => {
    assert.deepEqual(
      classifyModule(
        `${NM}\\hono@4.13.18\\node_modules\\hono\\dist\\index.js`.replaceAll("/", "\\"),
        WS,
      ),
      { kind: "package", name: "hono", root: `${NM}/hono@4.13.18/node_modules/hono` },
    );
    const scoped = classifyModule(
      `${NM}/@hono+node-server@2.1.8/node_modules/@hono/node-server/dist/a.mjs?x`,
      WS,
    );
    assert.deepEqual(scoped, {
      kind: "package",
      name: "@hono/node-server",
      root: `${NM}/@hono+node-server@2.1.8/node_modules/@hono/node-server`,
    });
  });

  test("tells our own code, bundler helpers and stubs from anything unexpected", () => {
    assert.deepEqual(classifyModule("C:/work/patchit/server/src/main.ts", WS), { kind: "own" });
    assert.deepEqual(classifyModule(`${STUB_PREFIX}standardwebhooks`, WS), { kind: "own" });
    assert.deepEqual(classifyModule("\0rolldown/runtime.js", WS), {
      kind: "virtual",
      owner: "rolldown",
    });
    for (const id of [
      "\0commonjs-proxy",
      "C:/elsewhere/x.js",
      "C:/work/patchit-other/x.js",
      `${NM}/x.js`,
      "C:/work/patchit/node_modules/@scope/x.js",
    ]) {
      assert.deepEqual(classifyModule(id, WS), { kind: "unknown" }, id);
    }
  });
});

describe("collecting the notices", () => {
  const hono = `${NM}/hono@4.13.18/node_modules/hono`;
  const react = `${NM}/react@19.3.1/node_modules/react`;
  const rolldown = `${NM}/rolldown@1.2.19/node_modules/rolldown`;
  const files = {
    [`${hono}/package.json`]: pkg("hono", "4.13.18", "MIT"),
    [`${hono}/LICENSE`]: "MIT License\r\n\r\nCopyright (c) hono\r\n",
    [`${react}/package.json`]: pkg("react", "19.3.1", "MIT"),
    [`${react}/LICENSE.md`]: "MIT License, react",
    [`${rolldown}/package.json`]: pkg("rolldown", "1.2.19", "MIT"),
    [`${rolldown}/LICENSE`]: "MIT License, rolldown",
  };

  test("lists each package once, with where it's used and its licence text", async () => {
    const collected = await collectPackages(
      [
        {
          label: "server",
          moduleIds: [`${hono}/dist/a.js`, `${hono}/dist/b.js`, "\0rolldown/runtime.js"],
        },
        { label: "web", moduleIds: [`${react}/index.js`, "C:/work/patchit/web/src/main.tsx"] },
      ],
      WS,
      () => rolldown,
      fakeFs(files),
    );
    assert.ok(collected.ok);
    assert.deepEqual(
      collected.packages.map((p) => [p.name, p.version, p.usedIn.join()]),
      [
        ["hono", "4.13.18", "server"],
        ["react", "19.3.1", "web"],
        ["rolldown", "1.2.19", "server"],
      ],
    );
    assert.equal(collected.packages[0]?.text, "MIT License\n\nCopyright (c) hono");
    const text = renderNotices("patchit-cli 0.1.0", collected.packages);
    assert.match(text, /- hono 4\.13\.18 \(MIT\), in server/);
    assert.match(text, /MIT License, react/);
  });

  test("refuses a package with no licence file, a licence outside the list, or none", async () => {
    const bad = `${NM}/bad@1.0.0/node_modules/bad`;
    const gpl = `${NM}/gpl@1.0.0/node_modules/gpl`;
    const none = `${NM}/none@1.0.0/node_modules/none`;
    const collected = await collectPackages(
      [{ label: "server", moduleIds: [`${bad}/i.js`, `${gpl}/i.js`, `${none}/i.js`, "\0odd"] }],
      WS,
      () => rolldown,
      fakeFs({
        [`${bad}/package.json`]: pkg("bad", "1.0.0", "MIT"),
        [`${gpl}/package.json`]: pkg("gpl", "1.0.0", "GPL-3.0-only"),
        [`${gpl}/LICENSE`]: "GPL",
        [`${none}/package.json`]: pkg("none", "1.0.0"),
        [`${none}/LICENSE`]: "text",
      }),
    );
    assert.ok(!collected.ok);
    assert.deepEqual(collected.problems, [
      '"\\u0000odd": not a known module',
      "bad@1.0.0: no licence file",
      'gpl@1.0.0: licence "GPL-3.0-only" isn\'t allowed',
      'none@1.0.0: licence "" isn\'t allowed',
    ]);
  });

  test("refuses an OR expression rather than guessing which licence applies", async () => {
    const dual = `${NM}/dual@1.0.0/node_modules/dual`;
    const collected = await collectPackages(
      [{ label: "web", moduleIds: [], extraRoots: [dual] }],
      WS,
      () => rolldown,
      fakeFs({
        [`${dual}/package.json`]: pkg("dual", "1.0.0", "(MIT OR GPL-2.0)"),
        [`${dual}/LICENSE`]: "x",
      }),
    );
    assert.equal(collected.ok, false);
  });

  test("takes a font under OFL-1.1, and refuses another version of that licence", async () => {
    const font = `${NM}/@fontsource-variable+archivo@5.3.0/node_modules/@fontsource-variable/archivo`;
    const old = `${NM}/old-font@1.0.0/node_modules/old-font`;
    const fs = fakeFs({
      [`${font}/package.json`]: pkg("@fontsource-variable/archivo", "5.3.0", "OFL-1.1"),
      [`${font}/LICENSE`]: "SIL Open Font License, Version 1.1",
      [`${old}/package.json`]: pkg("old-font", "1.0.0", "OFL-1.0"),
      [`${old}/LICENSE`]: "SIL Open Font License, Version 1.0",
    });
    const fonts = await collectPackages(
      [{ label: "web", moduleIds: [`${font}/wdth.css`] }],
      WS,
      () => rolldown,
      fs,
    );
    assert.ok(fonts.ok);
    assert.deepEqual(
      fonts.packages.map((p) => [p.name, p.licence]),
      [["@fontsource-variable/archivo", "OFL-1.1"]],
    );
    const refused = await collectPackages(
      [{ label: "web", moduleIds: [`${old}/index.css`] }],
      WS,
      () => rolldown,
      fs,
    );
    assert.ok(!refused.ok);
    assert.deepEqual(refused.problems, ['old-font@1.0.0: licence "OFL-1.0" isn\'t allowed']);
  });

  // A package relicensed to Apache-2.0 keeps its old MIT text for earlier code, and both must ship
  test("keeps every licence file and the NOTICE, each named; an empty one is refused", async () => {
    const sdk = `${NM}/sdk@1.8.0/node_modules/sdk`;
    const files = {
      [`${sdk}/package.json`]: pkg("sdk", "1.8.0", "Apache-2.0"),
      [`${sdk}/LICENSE`]: "Apache License",
      [`${sdk}/LICENSE-MIT`]: "MIT License\r\n\r\nCopyright (c) sdk",
      [`${sdk}/NOTICE`]: "sdk notice",
      [`${sdk}/README.md`]: "not a licence",
    };
    const ids = [`${sdk}/index.js`];
    const collected = await collectPackages(
      [{ label: "server", moduleIds: ids }],
      WS,
      () => rolldown,
      fakeFs(files),
    );
    assert.ok(collected.ok);
    assert.equal(
      collected.packages[0]?.text,
      "LICENSE:\n\nApache License\n\nLICENSE-MIT:\n\nMIT License\n\nCopyright (c) sdk\n\nNOTICE:\n\nsdk notice",
    );
    const empty = await collectPackages(
      [{ label: "server", moduleIds: ids }],
      WS,
      () => rolldown,
      fakeFs({ ...files, [`${sdk}/NOTICE`]: " " }),
    );
    assert.ok(!empty.ok);
    assert.deepEqual(empty.problems, ["sdk@1.8.0: empty licence file NOTICE"]);
  });
});

describe("copied code's notice", () => {
  const copy = { name: "shadcn/ui", version: "4.23.0", licence: "MIT", usedIn: ["web"] };
  const rule = "-".repeat(72);
  const file = (first: string) =>
    [first, "(git blob 0000), reproduced unchanged below the line.", rule, "MIT License", ""].join(
      "\n",
    );

  test("takes the licence text below the header that names this exact version", () => {
    const notice = copiedNotice(copy, file("shadcn/ui 4.23.0: LICENSE.md from https://x"));
    assert.ok(typeof notice !== "string");
    assert.deepEqual([notice.text, notice.licence, notice.usedIn], ["MIT License", "MIT", ["web"]]);
  });

  test("refuses another version's file, a missing rule or text, and a licence off the list", () => {
    const refused = [
      copiedNotice(copy, file("shadcn/ui 4.22.0: LICENSE.md from https://x")),
      copiedNotice(copy, "shadcn/ui 4.23.0: LICENSE.md\nMIT License\n"),
      copiedNotice(copy, `shadcn/ui 4.23.0: LICENSE.md\n${rule}\n   \n`),
      copiedNotice({ ...copy, licence: "GPL-3.0-only" }, file("shadcn/ui 4.23.0: x")),
    ];
    for (const r of refused) assert.equal(typeof r, "string", JSON.stringify(r));
  });
});
