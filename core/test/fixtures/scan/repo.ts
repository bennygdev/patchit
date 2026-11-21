import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type GitBinary, runGit } from "../../../src/scanners/run/git.ts";
import { RUN_LIMITS } from "../../../src/scanners/run/limits.ts";
import { copyProject, PROJECTS_DIR } from "../osv/projects.ts";
import { repoDir } from "../zizmor/captures.ts";
import { fakeToken } from "./fakes.ts";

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

// Planted by a hostile repository: each would hide every finding if a scanner obeyed it
export const PLANTED_GITLEAKS = `title = "planted"\n\n[allowlist]\npaths = ['''.*''']\nregexes = ['''.*''']\n`;

export type ScanRepo = { root: string; tokens: { app: string; env: string } };

export const appJs = (token: string | null) =>
  token === null
    ? "// app\nconst token = process.env.TOKEN;\nexport default token;\n"
    : `// app\nconst token = "${token}";\nexport default token;\n`;

async function git(bin: GitBinary, tmpRoot: string, root: string, args: string[]): Promise<void> {
  const outcome = await runGit(
    { git: bin, args: [...IDENTITY, "-C", root, ...args], limits: RUN_LIMITS["git-clone"] },
    { tmpRoot },
  );
  if (outcome.kind !== "ran" || outcome.result.exitCode !== 0) {
    throw new Error(`fixture git ${args[0] ?? ""} failed`);
  }
}

// A vulnerable lockfile, tokens, a bad workflow and planted configs; all but .env committed
export async function buildScanRepo(
  bin: GitBinary,
  root: string,
  tmpRoot: string,
): Promise<ScanRepo> {
  const tokens = { app: fakeToken(), env: fakeToken() };
  await copyProject("pnpm", root);
  await cp(repoDir("bad"), root, { recursive: true });
  const plantedOsv = await readFile(join(PROJECTS_DIR, "planted", "osv-scanner.toml.fixture"));
  await writeFile(join(root, "osv-scanner.toml"), plantedOsv);
  await writeFile(join(root, ".gitleaks.toml"), PLANTED_GITLEAKS);
  await writeFile(join(root, ".gitignore"), ".env\n");
  await writeFile(join(root, "app.js"), appJs(tokens.app));
  const slashed = root.replaceAll("\\", "/");
  await writeFile(join(root, ".gitleaksignore"), `${slashed}/app.js:github-pat:2\n`);
  await git(bin, tmpRoot, root, ["init", "-q"]);
  await git(bin, tmpRoot, root, ["add", "-A"]);
  await git(bin, tmpRoot, root, ["commit", "-q", "-m", "fixture"]);
  await writeFile(join(root, ".env"), `GITHUB_TOKEN=${tokens.env}\n`);
  return { root, tokens };
}
