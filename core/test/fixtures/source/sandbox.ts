import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// A nested temp root, so a path that escaped the copy would still land inside the sandbox
export type Sandbox = {
  dir: string;
  tmpRoot: string;
  list(): Promise<string[]>;
  remove(): Promise<void>;
};

export async function makeSandbox(): Promise<Sandbox> {
  // The real path, as the sources return theirs (Windows runners' TEMP is an 8.3 short name)
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "patchit-test-")));
  const tmpRoot = path.join(dir, "a", "b", "tmp");
  await mkdir(tmpRoot, { recursive: true });
  return {
    dir,
    tmpRoot,
    list: () => listTree(dir),
    remove: () => rm(dir, { recursive: true, force: true, maxRetries: 5 }),
  };
}

// Every path under dir, "/"-separated, without following links
export async function listTree(dir: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (relative: string) => {
    const entries = await readdir(path.join(dir, relative), { withFileTypes: true });
    for (const entry of entries) {
      const child = relative === "" ? entry.name : `${relative}/${entry.name}`;
      found.push(child);
      if (entry.isDirectory()) await walk(child);
    }
  };
  await walk("");
  return found.sort();
}

// Paths, sizes, times and content hashes: equal snapshots mean nothing was written
export async function snapshot(dir: string): Promise<string[]> {
  const lines: string[] = [];
  for (const relative of await listTree(dir)) {
    const full = path.join(dir, relative);
    const info = await lstat(full);
    const hash = info.isFile()
      ? createHash("sha256")
          .update(await readFile(full))
          .digest("hex")
      : "";
    lines.push(`${relative} ${info.size} ${info.mtimeMs} ${hash}`);
  }
  return lines;
}

export async function writeTree(dir: string, files: Record<string, string>): Promise<void> {
  for (const [relative, text] of Object.entries(files)) {
    const full = path.join(dir, ...relative.split("/"));
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, text);
  }
}

// Folder links use junctions on Windows, which need no privilege; false when links can't be made
export async function makeLink(target: string, at: string, kind: "dir" | "file"): Promise<boolean> {
  const type = kind === "file" ? "file" : process.platform === "win32" ? "junction" : "dir";
  try {
    await symlink(target, at, type);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EPERM") return false;
    throw error;
  }
}
