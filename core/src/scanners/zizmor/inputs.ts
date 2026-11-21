import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { sortCodePoints } from "../../findings/fingerprint.ts";
import type { CollectMode } from "./stderr.ts";

// DESIGN.md §6.5: the same entry and depth caps as a tarball
export const WALK_ENTRY_CAP = 200_000;
export const WALK_DEPTH_CAP = 64;

const YAML = /\.ya?ml$/;
const ACTION = /^action\.ya?ml$/;
const DEPENDABOT = /^dependabot\.ya?ml$/;
const PRE_COMMIT = new Set([".pre-commit-config.yaml", ".pre-commit-hooks.yaml"]);

// zizmor v1.32.0's file rules with --collect=all (InputKind::from_path in its registry)
export function isZizmorInput(path: string, mode: CollectMode): boolean {
  const parts = path.split("/");
  const name = parts.at(-1) ?? "";
  const dir = parts.slice(0, -1);
  if (ACTION.test(name)) return true;
  if (mode === "repo_root") {
    if (dir.length === 2 && dir[0] === ".github" && dir[1] === "workflows") return YAML.test(name);
    if (DEPENDABOT.test(name)) return dir.length === 1 && dir[0] === ".github";
    return PRE_COMMIT.has(name) && dir.length === 0;
  }
  if (YAML.test(name) && dir.at(-2) === ".github" && dir.at(-1) === "workflows") return true;
  return DEPENDABOT.test(name) || PRE_COMMIT.has(name);
}

export type InputList = { paths: string[]; complete: boolean };

export type ReadDir = (dir: string) => Promise<Dirent[]>;

const readEntries: ReadDir = (dir) => readdir(dir, { withFileTypes: true });

// Lists what zizmor would collect, like its walker: regular files only, links not followed
export async function listZizmorInputs(
  scanRoot: string,
  mode: CollectMode,
  read: ReadDir = readEntries,
): Promise<InputList> {
  const paths: string[] = [];
  const pending: { dir: string; rel: string[] }[] = [{ dir: scanRoot, rel: [] }];
  let entries = 0;
  let complete = true;
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    let children: Dirent[];
    try {
      children = await read(next.dir);
    } catch {
      complete = false;
      continue;
    }
    for (const child of children) {
      entries += 1;
      if (entries > WALK_ENTRY_CAP) return { paths, complete: false };
      const rel = [...next.rel, child.name];
      if (child.isDirectory()) {
        if (rel.length < WALK_DEPTH_CAP) pending.push({ dir: join(next.dir, child.name), rel });
        else complete = false;
      } else if (child.isFile()) {
        const path = rel.join("/").normalize("NFC");
        if (isZizmorInput(path, mode)) paths.push(path);
      }
    }
  }
  return { paths: sortCodePoints(paths), complete };
}
