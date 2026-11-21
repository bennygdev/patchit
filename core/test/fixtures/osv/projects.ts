import { copyFile, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const PROJECTS_DIR = fileURLToPath(new URL("./projects/", import.meta.url));

export const PROJECT_NAMES = [
  "pnpm",
  "cargo",
  "go",
  "mal",
  "planted",
  "vendored",
  "clean",
  "broken",
] as const;
export type ProjectName = (typeof PROJECT_NAMES)[number];

const SUFFIX = ".fixture";

// Stored with a suffix so no tool reads these lockfiles as the repository's own
export async function copyProject(name: ProjectName, dest: string): Promise<void> {
  await copyTree(join(PROJECTS_DIR, name), join(dest, name));
}

async function copyTree(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    if (entry.isDirectory()) await copyTree(source, join(to, entry.name));
    else if (entry.name.endsWith(SUFFIX)) {
      await copyFile(source, join(to, entry.name.slice(0, -SUFFIX.length)));
    }
  }
}
