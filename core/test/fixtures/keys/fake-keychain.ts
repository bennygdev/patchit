import type { KeyName } from "../../../src/api/common.ts";
import type { KeyBackend } from "../../../src/keys/backend.ts";

export type FakeKeychain = KeyBackend & {
  readonly entries: Map<KeyName, string>;
  failing: boolean;
};

// Stands in for the OS keychain; `failing` makes every call fail like a locked keychain
export function fakeKeychain(maxValueUnits: number | null = null): FakeKeychain {
  const entries = new Map<KeyName, string>();
  const fake: FakeKeychain = {
    source: "keychain",
    maxValueUnits,
    entries,
    failing: false,
    read: async (name) =>
      fake.failing ? { ok: false } : { ok: true, value: entries.get(name) ?? null },
    write: async (name, value) => {
      if (fake.failing) return { ok: false };
      entries.set(name, value);
      return { ok: true };
    },
    remove: async (name) => {
      if (fake.failing) return { ok: false };
      entries.delete(name);
      return { ok: true };
    },
  };
  return fake;
}
