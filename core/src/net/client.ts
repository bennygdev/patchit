import type { RunMode } from "../api/common.ts";
import { NetError } from "./errors.ts";
import { type StartTimer, startRealTimer } from "./life.ts";
import { type NetPurpose, type NetRule, PURPOSES } from "./purposes.ts";
import { type SendDeps, send } from "./send.ts";
import { type BaseUrlCheck, checkCompatibleBaseUrl, checkOllamaBaseUrl } from "./urls.ts";

export type NetOptions = {
  readonly version: string;
  readonly fetch: typeof fetch;
  // npx when left out, so host.docker.internal is refused unless the server says Docker
  readonly mode?: RunMode;
  readonly startTimer?: StartTimer;
  readonly compatibleBaseUrl?: () => string | null;
  readonly ollamaBaseUrl?: () => string | null;
};

export type Net = {
  readonly forPurpose: (purpose: NetPurpose) => typeof fetch;
};

const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;

type ConfiguredPurpose = {
  readonly read: () => string | null;
  readonly check: (raw: string) => BaseUrlCheck;
};

// DESIGN.md §10.1: these purposes reach only the base URL the user set, read on every request
function configuredRule(purpose: NetPurpose, configured: ConfiguredPurpose): NetRule {
  const raw = configured.read();
  const checked = raw === null ? null : configured.check(raw);
  if (checked === null || !checked.ok) {
    const why = checked === null ? "no base URL is set" : "its base URL isn't allowed";
    const message = `${purpose}: ${why}. Set the AI base URL in Settings.`;
    throw new NetError("not_configured", purpose, null, message);
  }
  return { ...PURPOSES[purpose], origins: [checked.origin] };
}

export function createNet(options: NetOptions): Net {
  if (!VERSION.test(options.version)) {
    throw new TypeError("createNet needs a plain version string for the User-Agent.");
  }
  const deps: SendDeps = {
    fetch: options.fetch,
    userAgent: `patchit/${options.version}`,
    startTimer: options.startTimer ?? startRealTimer,
  };
  const mode = { mode: options.mode ?? "npx" } as const;
  const configured: Partial<Record<NetPurpose, ConfiguredPurpose>> = {
    "ai-compatible": {
      read: options.compatibleBaseUrl ?? (() => null),
      check: (raw) => checkCompatibleBaseUrl(raw, mode),
    },
    "ai-ollama": {
      read: options.ollamaBaseUrl ?? (() => null),
      check: (raw) => checkOllamaBaseUrl(raw, mode),
    },
  };

  return {
    forPurpose(purpose) {
      if (!Object.hasOwn(PURPOSES, purpose)) {
        throw new TypeError(`Unknown network purpose: ${String(purpose)}`);
      }
      const dynamic = configured[purpose];
      const bound: typeof fetch = async (input, init) => {
        const rule = dynamic === undefined ? PURPOSES[purpose] : configuredRule(purpose, dynamic);
        return send(purpose, rule, input, init, deps);
      };
      return bound;
    },
  };
}
