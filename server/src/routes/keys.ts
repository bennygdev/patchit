import { type KeyName, keyName } from "@patchit/core/api/common";
import { type KeysResponse, putKeyRequest, settableKeyName } from "@patchit/core/api/keys";
import type { BaseUrlBinding } from "@patchit/core/keys/store";
import { z } from "zod";
import { type ApiRoute, noParams, noQuery, readRoute, writeRoute } from "../http/routes.ts";
import type { Services } from "../services/services.ts";
import { keyError } from "./fail.ts";

// DESIGN.md §10.1, §11.1: the compatible key belongs to the address it was set for
export function compatibleBinding(s: Services): BaseUrlBinding {
  const { ai } = s.settings.current();
  const fromSettings = ai.provider === "openai-compatible" ? ai.baseUrl : null;
  return { baseUrl: s.keys.compatibleBaseUrl ?? fromSettings };
}

const bindingFor = (s: Services, name: KeyName): BaseUrlBinding | undefined =>
  name === "openai-compatible" ? compatibleBinding(s) : undefined;

// DESIGN.md §16.15 and §13.8: set, delete and has; no route ever answers with a value
export function keyRoutes(s: Services): ApiRoute[] {
  return [
    readRoute({
      method: "GET",
      path: "/api/keys",
      params: noParams,
      query: noQuery,
      handle: async ({ c }) => {
        const keys: KeysResponse["keys"] = [];
        for (const name of keyName.options) {
          keys.push({ name, ...(await s.keys.has(name, bindingFor(s, name))) });
        }
        const answer: KeysResponse = { keys };
        return c.json(answer);
      },
    }),
    // GitHub tokens come only from the device flow or a PAT, so its name isn't accepted here
    writeRoute({
      method: "PUT",
      path: "/api/keys/:name",
      params: z.strictObject({ name: settableKeyName }),
      query: noQuery,
      body: putKeyRequest,
      handle: async ({ c, params, body }) => {
        const set = await s.keys.set(params.name, body.value, bindingFor(s, params.name));
        return set.ok ? c.body(null, 204) : keyError(set);
      },
    }),
    readRoute({
      method: "DELETE",
      path: "/api/keys/:name",
      params: z.strictObject({ name: keyName }),
      query: noQuery,
      handle: async ({ c, params }) => {
        const removed = await s.keys.delete(params.name);
        if (!removed.ok) return keyError(removed);
        if (params.name === "github") {
          await s.settings.update((f) => ({ ...f, github: { ...f.github, login: null } }));
        }
        return c.body(null, 204);
      },
    }),
  ];
}
