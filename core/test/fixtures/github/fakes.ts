import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createGithubAuth } from "../../../src/github/auth.ts";
import { createGithubClient } from "../../../src/github/client.ts";
import { createDeviceFlows } from "../../../src/github/device-flow.ts";
import type { GithubTokenStore, StoreWrite } from "../../../src/github/token.ts";
import { createNet } from "../../../src/net/client.ts";
import { CLIENT_ID, FakeGithub } from "./fake-github.ts";

export const START = Date.parse("2026-11-21T03:00:00.000Z");

// Sleeping moves the clock on at once, so a 900 s flow runs in a few milliseconds
export class FakeClock {
  ms = START;
  readonly sleeps: number[] = [];
  readonly now = (): number => this.ms;
  readonly sleep = async (ms: number, signal: AbortSignal): Promise<void> => {
    this.sleeps.push(ms);
    if (!signal.aborted) this.ms += ms;
    await new Promise((resolve) => setImmediate(resolve));
  };
}

export class MemoryStore implements GithubTokenStore {
  value: string | null = null;
  canWrite = true;
  setReply: StoreWrite = { ok: true };
  throwOnSet: ((value: string) => Error) | null = null;
  readonly writes: string[] = [];
  readonly get = async (): Promise<string | null> => this.value;
  readonly set = async (value: string): Promise<StoreWrite> => {
    if (this.throwOnSet !== null) throw this.throwOnSet(value);
    if (!this.setReply.ok) return this.setReply;
    this.value = value;
    this.writes.push(value);
    return { ok: true };
  };
  readonly delete = async (): Promise<StoreWrite> => {
    this.value = null;
    return { ok: true };
  };
  readonly writable = async (): Promise<boolean> => this.canWrite;
}

// The real allowlisted client over the fake GitHub, so purposes and redirects are exercised
export function harness() {
  const clock = new FakeClock();
  const github = new FakeGithub(clock);
  const net = createNet({
    version: "0.1.0",
    fetch: github.fetch,
    startTimer: () => () => undefined,
  });
  const store = new MemoryStore();
  const settings = { clientId: CLIENT_ID as string | null };
  const lines: string[] = [];
  const oauthFetch = net.forPurpose("github-oauth");
  const auth = createGithubAuth({
    store,
    oauthFetch,
    clientId: () => settings.clientId,
    now: clock.now,
  });
  const client = createGithubClient({
    apiFetch: net.forPurpose("github-api"),
    tarballFetch: net.forPurpose("github-tarball"),
    auth,
    now: clock.now,
  });
  const connected: (string | null)[] = [];
  const flows = createDeviceFlows({
    oauthFetch,
    auth,
    getUser: client.getUser,
    clientId: () => settings.clientId,
    now: clock.now,
    sleep: clock.sleep,
    newId: randomUUID,
    onConnected: (login) => {
      connected.push(login);
    },
    log: (line) => {
      lines.push(line);
    },
  });
  return { clock, github, net, store, settings, auth, client, flows, connected, lines };
}

export type Harness = ReturnType<typeof harness>;

// A signed-in app token, as the device flow leaves it
export async function signedIn(h: Harness): Promise<{ access: string; refresh: string }> {
  const issued = h.github.issue();
  const saved = await h.auth.saveGrant({
    accessToken: issued.access,
    refreshToken: issued.refresh,
    expiresIn: 28800,
    refreshExpiresIn: 15897600,
  });
  assert.equal(saved.ok, true);
  return issued;
}

const TOKEN_SHAPE = /gh[opsur]_|github_pat_|codeload\.github\.com\/[^"\s]*\?/;

// DESIGN.md §13.9: nothing the browser could see holds a token, device code or tarball link
export function assertNoSecrets(value: unknown, secrets: readonly string[]): void {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  for (const secret of secrets) assert.ok(!text.includes(secret), `a secret leaked: ${text}`);
  assert.doesNotMatch(text, TOKEN_SHAPE);
}
