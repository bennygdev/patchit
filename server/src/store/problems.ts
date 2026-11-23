import { type AtomicFs, errCode, renameWithRetry } from "@patchit/core/fs/atomic-write";

// Paths are relative to the data folder, as doctor shows them (DESIGN.md §16.16)
export type CorruptFile = { path: string; movedTo: string | null; at: string };
export type NewerFile = { path: string; schema: number };

export type FileProblem =
  | { kind: "corrupt"; path: string; problem: string }
  | { kind: "newer"; path: string; schema: number };

type CorruptEntry = CorruptFile & { absolute: string; handled: boolean };

// Colons can't be in Windows file names, so the time is written compactly
function stamp(at: string): string {
  return at.replace(/[-:]/g, "").replace(".", "");
}

// DESIGN.md §12.5: a bad file is reported, then moved aside before patchit writes that path again
export class Problems {
  readonly #corrupt: CorruptEntry[] = [];
  readonly #newer = new Map<string, NewerFile>();

  reportCorrupt(absolute: string, path: string, at: string): void {
    if (this.#corrupt.some((e) => e.absolute === absolute && !e.handled)) return;
    this.#corrupt.push({ absolute, path, at, movedTo: null, handled: false });
  }

  reportNewer(path: string, schema: number): void {
    this.#newer.set(path, { path, schema });
  }

  clearNewer(path: string): void {
    this.#newer.delete(path);
  }

  async moveAside(absolute: string, fs: AtomicFs): Promise<void> {
    for (const entry of this.#corrupt) {
      if (entry.absolute !== absolute || entry.handled) continue;
      const suffix = `.corrupt-${stamp(entry.at)}`;
      try {
        await renameWithRetry(absolute, `${absolute}${suffix}`, fs);
        entry.movedTo = `${entry.path}${suffix}`;
      } catch (err) {
        if (errCode(err) !== "ENOENT") throw err;
      }
      entry.handled = true;
    }
  }

  dropUnder(dirRel: string): void {
    const prefix = `${dirRel}/`;
    for (let i = this.#corrupt.length - 1; i >= 0; i--) {
      if (this.#corrupt[i]?.path.startsWith(prefix)) this.#corrupt.splice(i, 1);
    }
    for (const path of [...this.#newer.keys()]) {
      if (path.startsWith(prefix)) this.#newer.delete(path);
    }
  }

  corruptFiles(): CorruptFile[] {
    return this.#corrupt.map(({ path, movedTo, at }) => ({ path, movedTo, at }));
  }

  newerFiles(): NewerFile[] {
    return [...this.#newer.values()];
  }
}
