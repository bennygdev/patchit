import type { KeyName } from "../api/common.ts";

export type BackendRead = { ok: true; value: string | null } | { ok: false };

export type BackendDone = { ok: true } | { ok: false };

// Where patchit itself keeps keys: the OS keychain (npx) or memory (Docker), DESIGN.md §11.2
export interface KeyBackend {
  readonly source: "keychain" | "memory";
  // The most UTF-16 code units one entry holds, or null when the store has no small limit
  readonly maxValueUnits: number | null;
  read(name: KeyName): Promise<BackendRead>;
  write(name: KeyName, value: string): Promise<BackendDone>;
  remove(name: KeyName): Promise<BackendDone>;
}

export function createMemoryBackend(): KeyBackend {
  const values = new Map<KeyName, string>();
  return {
    source: "memory",
    maxValueUnits: null,
    read: async (name) => ({ ok: true, value: values.get(name) ?? null }),
    write: async (name, value) => {
      values.set(name, value);
      return { ok: true };
    },
    remove: async (name) => {
      values.delete(name);
      return { ok: true };
    },
  };
}
