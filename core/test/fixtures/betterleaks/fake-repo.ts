import { randomInt } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type GitBinary, runGit } from "../../../src/scanners/run/git.ts";
import { RUN_LIMITS } from "../../../src/scanners/run/limits.ts";

const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE64 = `${ALNUM}/+`;

function randomFrom(alphabet: string, length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet.charAt(randomInt(alphabet.length));
  return out;
}

// Random every run and never committed, so no real key or fixed token is ever in the repo.
export type FakeTokens = {
  readonly app: string;
  readonly env: string;
  readonly allowed: string;
  readonly old: string;
  readonly awsKeyId: string;
  readonly awsSecret: string;
};

export function fakeGithubToken(): string {
  return `ghp_${randomFrom(ALNUM, 36)}`;
}

export function fakeTokens(): FakeTokens {
  return {
    app: fakeGithubToken(),
    env: fakeGithubToken(),
    allowed: fakeGithubToken(),
    old: fakeGithubToken(),
    awsKeyId: `AKIA${randomFrom(BASE32, 16)}`,
    awsSecret: randomFrom(BASE64, 40),
  };
}

export function tokenValues(tokens: FakeTokens): string[] {
  return Object.values(tokens);
}

// Each fake file's text; line numbers are fixed so the tests can name them.
export const FILES = {
  gitignore: ".env\n",
  app: (t: FakeTokens) => `// app\nconst token = "${t.app}";\nexport default token;\n`,
  aws: (t: FakeTokens) =>
    `[default]\naws_access_key_id = ${t.awsKeyId}\naws_secret_access_key = ${t.awsSecret}\n`,
  allowed: (t: FakeTokens) => `const sample = "${t.allowed}"; // gitleaks:allow\n`,
  env: (t: FakeTokens) => `GITHUB_TOKEN=${t.env}\n`,
  old: (t: FakeTokens) => `const legacy = "${t.old}";\n`,
  // A planted config whose allowlist matches everything, as a hostile repository would carry
  plantedConfig: `title = "planted"\n\n[allowlist]\npaths = ['''.*''']\nregexes = ['''.*''']\n`,
  plantedIgnore: [
    "app.js:github-pat:2",
    "config/aws.ini:aws-access-token:2",
    "allowed.js:github-pat:1",
    ".env:github-pat:1",
    "",
  ].join("\n"),
} as const;

const IDENTITY = [
  "-c",
  "user.name=patchit test",
  "-c",
  "user.email=test@example.invalid",
  "-c",
  "commit.gpgsign=false",
  "-c",
  "init.defaultBranch=main",
];

export type FakeRepo = { readonly root: string; readonly commits: readonly string[] };

async function git(bin: GitBinary, tmpRoot: string, root: string, args: string[]): Promise<string> {
  const outcome = await runGit(
    { git: bin, args: [...IDENTITY, "-C", root, ...args], limits: RUN_LIMITS["git-clone"] },
    { tmpRoot },
  );
  if (outcome.kind !== "ran" || outcome.result.exitCode !== 0) {
    const tail = outcome.kind === "ran" ? outcome.result.stderrTail : outcome.kind;
    throw new Error(`fixture git ${args[0] ?? ""} failed: ${tail}`);
  }
  return new TextDecoder().decode(outcome.result.stdout).trim();
}

// Two commits: the first adds old.js, the second deletes it and adds the rest.
export async function buildFakeRepo(
  bin: GitBinary,
  root: string,
  tokens: FakeTokens,
  tmpRoot: string,
): Promise<FakeRepo> {
  await mkdir(join(root, "config"), { recursive: true });
  await git(bin, tmpRoot, root, ["init", "-q"]);
  await writeFile(join(root, ".gitignore"), FILES.gitignore);
  await writeFile(join(root, "app.js"), FILES.app(tokens));
  await writeFile(join(root, "old.js"), FILES.old(tokens));
  await git(bin, tmpRoot, root, ["add", "-A"]);
  await git(bin, tmpRoot, root, ["commit", "-q", "-m", "first"]);
  const first = await git(bin, tmpRoot, root, ["rev-parse", "HEAD"]);

  await rm(join(root, "old.js"));
  await writeFile(join(root, "config", "aws.ini"), FILES.aws(tokens));
  await writeFile(join(root, "allowed.js"), FILES.allowed(tokens));
  await writeFile(join(root, ".gitleaks.toml"), FILES.plantedConfig);
  await writeFile(join(root, ".gitleaksignore"), FILES.plantedIgnore);
  await git(bin, tmpRoot, root, ["add", "-A"]);
  await git(bin, tmpRoot, root, ["commit", "-q", "-m", "second"]);
  const second = await git(bin, tmpRoot, root, ["rev-parse", "HEAD"]);

  await writeFile(join(root, ".env"), FILES.env(tokens));
  return { root, commits: [first, second] };
}
