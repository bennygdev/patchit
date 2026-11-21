import { randomBytes } from "node:crypto";
import type { ProviderId } from "@patchit/core/api/common";
import { type Consent, type Settings, settings } from "@patchit/core/api/settings";
import { z } from "zod";
import {
  type FileSpec,
  readJson,
  type StoreContext,
  type UpdateResult,
  updateJson,
} from "./json-file.ts";
import { SETTINGS_FILE } from "./layout.ts";
import type { FileProblem } from "./problems.ts";

export const DEFAULT_MAX_UNITS_PER_SCAN = 50;

// DESIGN.md §12.3: the settings of §16.14 plus installId; strict, so no key can ride along
export const settingsFile = settings.extend({
  schema: z.literal(1),
  installId: z.string().regex(/^[0-9a-f]{32}$/),
});
export type SettingsFile = z.infer<typeof settingsFile>;

const spec: FileSpec<SettingsFile> = { rel: SETTINGS_FILE, schema: settingsFile };

export function newInstallId(): string {
  return randomBytes(16).toString("hex");
}

// DESIGN.md §16.14: the first-run defaults; nothing is preselected for the AI
export function defaultSettings(installId: string): SettingsFile {
  return {
    schema: 1,
    installId,
    osv: { mode: "online" },
    ai: {
      provider: null,
      model: null,
      fallbackModel: null,
      baseUrl: null,
      geminiTier: "free",
      customTrainsOnInput: true,
      autoExplain: true,
      maxUnitsPerScan: DEFAULT_MAX_UNITS_PER_SCAN,
      consents: [],
    },
    github: { clientId: null, appSlug: null, usingOwnApp: false, login: null },
    daily: { enabled: true },
  };
}

export function toSettings(file: SettingsFile): Settings {
  const { schema: _schema, installId: _installId, ...rest } = file;
  return rest;
}

export type ConsentKey = { provider: ProviderId; baseUrl: string; trainsOnInput: boolean };

const sameKey = (a: ConsentKey, b: ConsentKey): boolean =>
  a.provider === b.provider && a.baseUrl === b.baseUrl && a.trainsOnInput === b.trainsOnInput;

// DESIGN.md §10.6: one OK per provider, base URL and trains-on-input
export function consentFor(file: SettingsFile, key: ConsentKey): Consent | null {
  return file.ai.consents.find((c) => sameKey(c, key)) ?? null;
}

export function withConsent(file: SettingsFile, consent: Consent): SettingsFile {
  const others = file.ai.consents.filter((c) => !sameKey(c, consent));
  return { ...file, ai: { ...file.ai, consents: [...others, consent] } };
}

export function withoutConsents(file: SettingsFile): SettingsFile {
  return { ...file, ai: { ...file.ai, consents: [] } };
}

export type LoadedSettings = {
  settings: SettingsFile;
  problem: FileProblem | null;
};

export type SettingsRepo = {
  load(): Promise<LoadedSettings>;
  update(change: (current: SettingsFile) => SettingsFile): Promise<UpdateResult<SettingsFile>>;
};

export function settingsRepo(ctx: StoreContext): SettingsRepo {
  const run = <T>(task: () => Promise<T>): Promise<T> => ctx.queue.run(SETTINGS_FILE, task);
  return {
    // Missing or corrupt settings are replaced by defaults; a corrupt file is moved aside first
    load: () =>
      run(async () => {
        const read = await readJson(ctx, spec);
        if (read.kind === "ok") return { settings: read.value, problem: null };
        const fresh = defaultSettings(newInstallId());
        if (read.kind === "newer") return { settings: fresh, problem: read };
        const written = await updateJson(ctx, spec, () => fresh);
        const settingsNow = written.ok && written.value !== null ? written.value : fresh;
        return { settings: settingsNow, problem: read.kind === "corrupt" ? read : null };
      }),
    update: (change) =>
      run(() =>
        updateJson(ctx, spec, (current) => change(current ?? defaultSettings(newInstallId()))),
      ),
  };
}
