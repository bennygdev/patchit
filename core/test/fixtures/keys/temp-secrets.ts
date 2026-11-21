import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type TempSecrets = {
  readonly dir: string;
  write: (file: string, content: string | Uint8Array) => Promise<string>;
  cleanup: () => Promise<void>;
};

// A fresh stand-in for /run/secrets per test
export async function tempSecrets(): Promise<TempSecrets> {
  const dir = await mkdtemp(join(tmpdir(), "patchit-keys-test-"));
  return {
    dir,
    write: async (file, content) => {
      const path = join(dir, file);
      await writeFile(path, content);
      return path;
    },
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}
