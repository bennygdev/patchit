export type InstallCode =
  | "not_available"
  | "changed"
  | "http_status"
  | "network"
  | "timeout"
  | "size_mismatch"
  | "truncated"
  | "hash_mismatch"
  | "bad_archive"
  | "unsafe_entry"
  | "unsupported_archive"
  | "header_mismatch"
  | "entry_missing"
  | "entry_duplicate"
  | "entry_not_file"
  | "too_large"
  | "crc_mismatch"
  | "binary_mismatch"
  | "io";

export type Failure = { ok: false; code: InstallCode; message: string };

export type Extracted = { ok: true; bytes: Buffer } | Failure;

export function fail(code: InstallCode, message: string): Failure {
  return { ok: false, code, message };
}

// Archive names come from a verified release, but are quoted and escaped before display
export function quote(name: string): string {
  return JSON.stringify(name.length > 200 ? `${name.slice(0, 200)}…` : name);
}

export function isTooLarge(error: unknown): boolean {
  return error instanceof RangeError && "code" in error && error.code === "ERR_BUFFER_TOO_LARGE";
}

export function tooLarge(cap: number): Failure {
  return fail("too_large", `The archive unpacks to more than the ${cap}-byte limit.`);
}
