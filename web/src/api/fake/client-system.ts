import type { ApiClient } from "../client.ts";
import { providers } from "./ai.ts";
import type { FakeContext } from "./client.ts";
import { getScenario } from "./scenario.ts";
import { daily, doctor } from "./system.ts";

type SystemMethods = Pick<
  ApiClient,
  | "getSettings"
  | "patchSettings"
  | "listKeys"
  | "setKey"
  | "deleteKey"
  | "getDoctor"
  | "installScanners"
  | "refreshThreatData"
  | "getDaily"
  | "runDaily"
>;

export function systemApi(ctx: FakeContext): SystemMethods {
  const { store } = ctx;
  const health = structuredClone(doctor);
  const job = structuredClone(daily);

  return {
    getSettings: () => ctx.reply(store.settings),

    // Changing provider sets its suggested model and default URL (DESIGN.md §16.14)
    async patchSettings(body) {
      const { settings } = store;
      if (body.osv) Object.assign(settings.osv, body.osv);
      if (body.daily) {
        Object.assign(settings.daily, body.daily);
        job.enabled = settings.daily.enabled;
      }
      if (body.github) {
        Object.assign(settings.github, body.github);
        settings.github.usingOwnApp = settings.github.clientId !== null;
      }
      if (body.ai) {
        const { provider, ...rest } = body.ai;
        if (provider !== undefined && provider !== settings.ai.provider) {
          const info = providers.find((p) => p.id === provider);
          Object.assign(settings.ai, {
            provider,
            model: info?.suggestedModel ?? null,
            baseUrl: info?.baseUrl ?? null,
          });
        }
        Object.assign(settings.ai, rest);
      }
      return ctx.reply(settings);
    },

    // The openai-compatible key counts only for the URL it was set for (DESIGN.md §16.15)
    listKeys: () =>
      ctx.reply({
        keys: store.keys.map((k) =>
          k.name === "openai-compatible" &&
          k.set &&
          store.compatibleKeyUrl !== store.settings.ai.baseUrl
            ? { ...k, set: false }
            : k,
        ),
      }),

    // The value is never kept: the fake only records that a key is set (DESIGN.md §11.3)
    async setKey(name) {
      const key = store.keys.find((k) => k.name === name);
      if (!key?.writable) {
        return ctx.fail(409, "key_managed_externally", "This key is set outside patchit.");
      }
      if (name === "openai-compatible") {
        if (!store.settings.ai.baseUrl) {
          return ctx.fail(409, "provider_not_configured", "Set the server's URL first.");
        }
        store.compatibleKeyUrl = store.settings.ai.baseUrl;
      }
      Object.assign(key, { set: true, source: "keychain" });
      return ctx.done();
    },

    async deleteKey(name) {
      const key = store.keys.find((k) => k.name === name);
      if (!key?.writable) {
        return ctx.fail(
          409,
          "key_managed_externally",
          "This key comes from an environment variable. Remove it there.",
        );
      }
      Object.assign(key, { set: false, source: null });
      return ctx.done();
    },

    getDoctor: () =>
      ctx.reply({
        ...health,
        git: getScenario().git ? health.git : { found: false, version: null },
      }),

    async installScanners() {
      for (const scanner of health.scanners) scanner.state = "ok";
      return ctx.done();
    },

    async refreshThreatData() {
      const at = new Date().toISOString();
      health.threat.kev = { ...health.threat.kev, state: "fresh", fetchedAt: at };
      health.threat.epss = { ...health.threat.epss, state: "fresh", fetchedAt: at };
      return ctx.done();
    },

    getDaily: () => ctx.reply(job),

    async runDaily() {
      job.lastRunAt = new Date().toISOString();
      job.nextRunAt = new Date(Date.now() + 86_400_000).toISOString();
      return ctx.done();
    },
  };
}
