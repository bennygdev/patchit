import { z } from "zod";
import { isoTime } from "../api/common.ts";
import { type BaseUrlOptions, checkCompatibleBaseUrl } from "../net/urls.ts";
import { checkKeyValue } from "./value.ts";

const secretText = z.string().refine((text) => {
  const checked = checkKeyValue(text);
  return checked.ok && checked.value === text;
});

export const githubToken = z.strictObject({
  kind: z.enum(["app", "pat"]),
  accessToken: secretText,
  refreshToken: secretText.optional(),
  accessExpiresAt: isoTime.optional(),
  refreshExpiresAt: isoTime.optional(),
});
export type GithubToken = z.infer<typeof githubToken>;

// DESIGN.md §10.1: the `openai-compatible` key is kept with the URL it was set for, checked
// with the run mode so a Docker-only host isn't refused in Docker
export function compatibleEntryFor(options: BaseUrlOptions) {
  const baseUrl = z.string().refine((url) => checkCompatibleBaseUrl(url, options).ok);
  return z.strictObject({ baseUrl, apiKey: secretText });
}
export type CompatibleEntry = z.infer<ReturnType<typeof compatibleEntryFor>>;

// Entries read back from a keychain are untrusted; a bad one is reported, never thrown
export function parseStored<T>(schema: z.ZodType<T>, text: string): T | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : null;
}
