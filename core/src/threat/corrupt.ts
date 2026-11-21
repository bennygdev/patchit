import type { AtomicFs } from "./atomic-write.ts";

export type CorruptFile = { path: string; movedTo: string | null; at: string };

type Entry = CorruptFile & { absolute: string; handled: boolean };

function stamp(at: string): string {
  return at.replace(/[-:]/g, "").replace(/\.\d+/, "");
}

function isMissing(err: unknown): boolean {
  return err instanceof Error && "code" in err && err.code === "ENOENT";
}

// DESIGN.md §12.5: a bad file is reported, then moved aside before patchit writes that path again
export class CorruptFiles {
  readonly #entries: Entry[] = [];

  report(absolute: string, path: string, at: string): void {
    if (this.#entries.some((e) => e.absolute === absolute && !e.handled)) return;
    this.#entries.push({ absolute, path, at, movedTo: null, handled: false });
  }

  async moveAside(absolute: string, fs: AtomicFs): Promise<void> {
    for (const entry of this.#entries) {
      if (entry.absolute !== absolute || entry.handled) continue;
      const suffix = `.corrupt-${stamp(entry.at)}`;
      try {
        await fs.rename(absolute, `${absolute}${suffix}`);
        entry.movedTo = `${entry.path}${suffix}`;
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
      entry.handled = true;
    }
  }

  list(): CorruptFile[] {
    return this.#entries.map(({ path, movedTo, at }) => ({ path, movedTo, at }));
  }
}
