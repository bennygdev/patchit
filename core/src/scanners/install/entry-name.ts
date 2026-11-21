export type NameCheck =
  | { ok: true; canonical: string; isDir: boolean }
  | { ok: false; reason: string };

// DESIGN.md §4.4; any colon is refused: a drive letter, or a Windows alternate data stream
export function checkEntryName(raw: string): NameCheck {
  if (raw === "") return { ok: false, reason: "has an empty name" };
  if (/\p{Cc}/u.test(raw)) return { ok: false, reason: "has a control character" };
  if (raw.includes("\\")) return { ok: false, reason: "has a backslash" };
  if (raw.includes(":")) return { ok: false, reason: "has a drive letter or colon" };
  if (raw.startsWith("/")) return { ok: false, reason: "has an absolute path" };
  const segments = raw.split("/");
  if (segments.includes("..")) return { ok: false, reason: "has a .. segment" };
  const kept = segments.filter((segment) => segment !== "" && segment !== ".");
  return { ok: true, canonical: kept.join("/"), isDir: raw.endsWith("/") };
}
