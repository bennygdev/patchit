import type { ProviderId } from "@patchit/core/api/common";
import type { DailyStatus, Doctor } from "@patchit/core/api/doctor";
import {
  githubAppSlug,
  githubClientId,
  MAX_UNITS_PER_SCAN,
  type SettingsPatch,
} from "@patchit/core/api/settings";

export const POLL_MS = 1500;
// A threat refresh or daily run answers 202 at once; the screen watches for this long
export const REFRESH_WAIT_MS = 60_000;
export const RUN_WAIT_MS = 10_000;
export const MODEL_MAX = 200;

export type SettingsSave = (body: SettingsPatch, onSaved?: () => void) => void;

export type DailyOutcome = "scanned" | "skipped" | "failed";

// DESIGN.md §14: uploads, and GitHub repositories with no connection, are skipped, not failed
const SKIP_CODES = new Set(["reupload_required", "github_not_connected"]);

export function dailyOutcome(result: DailyStatus["lastResult"][number]): DailyOutcome {
  if (result.ok) return "scanned";
  return result.error && SKIP_CODES.has(result.error.code) ? "skipped" : "failed";
}

export type ScannerActions = {
  canInstall: boolean;
  installing: boolean;
  needed: boolean;
  reason: string | null;
};

const NEEDS_INSTALL = new Set<Doctor["scanners"][number]["state"]>([
  "not_installed",
  "changed",
  "failed",
]);

// DESIGN.md §16.16: the Docker image's scanners are fixed, so its buttons are off
export function scannerActions(doctor: Doctor): ScannerActions {
  const installing = doctor.scanners.some((s) => s.state === "installing");
  const needed = doctor.scanners.some((s) => NEEDS_INSTALL.has(s.state));
  if (doctor.mode === "docker") {
    return {
      canInstall: false,
      installing,
      needed,
      reason: "The Docker image's scanners are fixed. Pull a newer image to update them.",
    };
  }
  return { canInstall: !installing, installing, needed, reason: null };
}

const fetchedSince = (at: string | null, since: number) =>
  at !== null && new Date(at).getTime() >= since;

export function threatRefreshed(doctor: Doctor, since: number): boolean {
  const { kev, epss } = doctor.threat;
  return fetchedSince(kev.fetchedAt, since) && fetchedSince(epss.fetchedAt, since);
}

export function waitingForRefresh(
  doctor: Doctor | undefined,
  since: number | null,
  now: number,
): boolean {
  if (since === null || now - since > REFRESH_WAIT_MS) return false;
  return doctor === undefined || !threatRefreshed(doctor, since);
}

export function doctorPoll(
  doctor: Doctor | undefined,
  refreshSince: number | null,
  now: number,
): number | false {
  if (doctor && scannerActions(doctor).installing) return POLL_MS;
  return waitingForRefresh(doctor, refreshSince, now) ? POLL_MS : false;
}

export function dailyPoll(
  daily: DailyStatus | undefined,
  runSince: number | null,
  now: number,
): number | false {
  if (daily?.running) return POLL_MS;
  return runSince !== null && now - runSince < RUN_WAIT_MS ? POLL_MS : false;
}

// The cap per scan, DESIGN.md §10.7: a whole number from 0 to 1,000, else null
export function parseCap(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,4}$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n <= MAX_UNITS_PER_SCAN ? n : null;
}

export type CapEdit = { kind: "same" } | { kind: "bad" } | { kind: "save"; cap: number };

// The cap saves on blur like a setting: unchanged text sends nothing
export function capEdit(text: string, current: number): CapEdit {
  const cap = parseCap(text);
  if (cap === null) return { kind: "bad" };
  return cap === current ? { kind: "same" } : { kind: "save", cap };
}

export type ModelsWait = "ready" | "provider" | "url" | "key";

// DESIGN.md §10.11: listing needs the provider, its address and its key, so ask only once all exist
export function modelsWait(
  provider: ProviderId | null,
  baseUrl: string | null,
  needsKey: boolean,
  keySet: boolean,
): ModelsWait {
  if (provider === null) return "provider";
  if ((provider === "ollama" || provider === "openai-compatible") && baseUrl === null) return "url";
  return needsKey && !keySet ? "key" : "ready";
}

// An empty model field clears the setting; anything else is sent trimmed
export function modelOrNull(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed.slice(0, MODEL_MAX);
}

export type GithubAppInput =
  | { ok: true; patch: NonNullable<SettingsPatch["github"]> }
  | { ok: false; field: "clientId" | "appSlug"; message: string };

// DESIGN.md §11.4: the user's own app; an empty client ID goes back to the project's app
export function parseGithubApp(clientIdText: string, slugText: string): GithubAppInput {
  const clientId = clientIdText.trim();
  const slug = slugText.trim();
  if (clientId === "") return { ok: true, patch: { clientId: null, appSlug: null } };
  if (!githubClientId.safeParse(clientId).success) {
    return { ok: false, field: "clientId", message: "Paste the client ID from the app's page." };
  }
  if (slug !== "" && !githubAppSlug.safeParse(slug).success) {
    return {
      ok: false,
      field: "appSlug",
      message: "Use the app's name as its address shows it: lower-case letters, digits, hyphens.",
    };
  }
  return { ok: true, patch: { clientId, appSlug: slug === "" ? null : slug } };
}
