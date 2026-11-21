import type { FileProblem } from "../store/problems.ts";
import type { SettingsFile } from "../store/settings.ts";
import type { Store } from "../store/store.ts";

export type SettingsWrite =
  | { readonly ok: true; readonly value: SettingsFile }
  | { readonly ok: false; readonly message: string };

export type SettingsService = {
  // The settings as last read or written; this process is the only writer (DESIGN.md §12.4)
  current(): SettingsFile;
  update(change: (current: SettingsFile) => SettingsFile): Promise<SettingsWrite>;
  readonly problem: FileProblem | null;
};

const NEWER =
  "settings.json was written by a newer patchit, so this one won't change it. Update patchit.";

export async function openSettings(store: Pick<Store, "settings">): Promise<SettingsService> {
  const loaded = await store.settings.load();
  let cached = loaded.settings;
  return {
    current: () => cached,
    problem: loaded.problem,
    async update(change) {
      const written = await store.settings.update(change);
      if (!written.ok || written.value === null) return { ok: false, message: NEWER };
      cached = written.value;
      return { ok: true, value: cached };
    },
  };
}
