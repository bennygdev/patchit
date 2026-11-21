import { z } from "zod";
import { keyName } from "./common.ts";

// GitHub tokens come only from the device flow or a PAT (DESIGN.md §16.15)
export const settableKeyName = keyName.exclude(["github"]);
export type SettableKeyName = z.infer<typeof settableKeyName>;

export const keySource = z.enum(["keychain", "env", "secret_file", "memory"]);
export type KeySource = z.infer<typeof keySource>;

// GET /api/keys never returns a value (DESIGN.md §11.3)
export const keysResponse = z.strictObject({
  keys: z.array(
    z.strictObject({
      name: keyName,
      set: z.boolean(),
      source: keySource.nullable(),
      writable: z.boolean(),
    }),
  ),
});
export type KeysResponse = z.infer<typeof keysResponse>;
export type KeyStatus = KeysResponse["keys"][number];

// PUT /api/keys/:name: trimmed, 1 to 8,192 characters, no control characters
export const putKeyRequest = z.strictObject({
  value: z
    .string()
    .trim()
    .min(1)
    .max(8192)
    .regex(/^[^\p{Cc}]+$/u),
});
export type PutKeyRequest = z.infer<typeof putKeyRequest>;
