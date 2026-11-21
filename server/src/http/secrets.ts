import crypto from "node:crypto";

// DESIGN.md §13.5: launch tokens and session IDs are 32 random bytes, base64url
export const SECRET_BYTES = 32;
export const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function newSecret(): string {
  return crypto.randomBytes(SECRET_BYTES).toString("base64url");
}

// Hashing first gives equal lengths, so the constant-time compare never throws or leaks one
export function sameSecret(given: string, known: string): boolean {
  const a = crypto.createHash("sha256").update(given, "utf8").digest();
  const b = crypto.createHash("sha256").update(known, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}
