import { type FileHandle, mkdir, open } from "node:fs/promises";
import path from "node:path";
import { errnoCode } from "./errors.ts";
import { resolveUnder } from "./paths/contain.ts";

export type WriteOutcome = "written" | "clash" | "outside";

export type OpenOutcome =
  | { kind: "opened"; handle: FileHandle }
  | { kind: "clash" }
  | { kind: "outside" };

export type TreeWriter = {
  ensureDir(segments: readonly string[]): Promise<WriteOutcome>;
  openFile(segments: readonly string[]): Promise<OpenOutcome>;
  writeFile(segments: readonly string[], data: Uint8Array): Promise<WriteOutcome>;
};

// The file system's own idea of "already there", for clashes the case folding missed
const CLASH_CODES = new Set(["EEXIST", "ENOTDIR", "EISDIR"]);

// Writes only under root, never over anything: folders 0700, files 0600 with flag wx
export function createTreeWriter(root: string): TreeWriter {
  const target = (segments: readonly string[]) => resolveUnder(root, segments.join("/"));

  const openFile = async (segments: readonly string[]): Promise<OpenOutcome> => {
    const file = target(segments);
    if (file === null) return { kind: "outside" };
    try {
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      return { kind: "opened", handle: await open(file, "wx", 0o600) };
    } catch (error) {
      if (CLASH_CODES.has(errnoCode(error) ?? "")) return { kind: "clash" };
      throw error;
    }
  };

  return {
    openFile,
    async ensureDir(segments) {
      const dir = target(segments);
      if (dir === null) return "outside";
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        return "written";
      } catch (error) {
        if (CLASH_CODES.has(errnoCode(error) ?? "")) return "clash";
        throw error;
      }
    },
    async writeFile(segments, data) {
      const opened = await openFile(segments);
      if (opened.kind !== "opened") return opened.kind;
      try {
        await opened.handle.writeFile(data);
      } finally {
        await opened.handle.close();
      }
      return "written";
    },
  };
}
