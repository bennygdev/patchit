import { z } from "zod";
import { failure, type GithubFailure, MESSAGES, netFailure } from "./failures.ts";
import { TOKEN_PATTERN } from "./token.ts";

const DEVICE_CODE_URL = "https://github.com/login/device/code";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const GITHUB_ORIGIN = "https://github.com";
const MAX_LIFETIME_SECONDS = 400 * 24 * 60 * 60;

export type DeviceCode = {
  readonly ok: true;
  readonly deviceCode: string;
  readonly userCode: string;
  readonly verificationUri: string;
  readonly expiresIn: number;
  readonly interval: number | null;
};

export type TokenGrant = {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly expiresIn?: number;
  readonly refreshExpiresIn?: number;
};

export type PollAnswer =
  | { readonly kind: "pending" }
  | { readonly kind: "slow_down"; readonly interval: number | null }
  | { readonly kind: "expired" }
  | { readonly kind: "denied" }
  | { readonly kind: "granted"; readonly grant: TokenGrant }
  | { readonly kind: "failed"; readonly code: string; readonly message: string }
  | { readonly kind: "unreachable"; readonly failure: GithubFailure };

export type RefreshAnswer =
  | { readonly kind: "granted"; readonly grant: TokenGrant }
  | { readonly kind: "rejected"; readonly code: string }
  | { readonly kind: "unreachable"; readonly failure: GithubFailure };

const token = z.string().regex(TOKEN_PATTERN);
const lifetime = z.int().positive().max(MAX_LIFETIME_SECONDS);

const deviceCodeReply = z.object({
  device_code: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
  user_code: z.string().regex(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/),
  verification_uri: z.url().refine((link) => URL.parse(link)?.origin === GITHUB_ORIGIN),
  expires_in: z.int().positive().max(3600),
  interval: z.int().nonnegative().max(3600).optional(),
});

const grantReply = z.object({
  access_token: token,
  refresh_token: token.optional(),
  expires_in: lifetime.optional(),
  refresh_token_expires_in: lifetime.optional(),
});

const errorReply = z.object({
  error: z.string().max(200),
  interval: z.int().nonnegative().max(3600).optional(),
});

const ERROR_CODE = /^[a-z_]{1,64}$/;

// GitHub's device-flow errors that end the flow, with what to tell the user
const FAILED_MESSAGES: Readonly<Record<string, string>> = {
  device_flow_disabled: "Device Flow is off for this GitHub App. Turn it on in the app's settings.",
  incorrect_client_credentials: "GitHub doesn't know this client ID. Check it in Settings.",
  incorrect_device_code: "GitHub didn't accept the sign-in code. Start again.",
  unsupported_grant_type: "GitHub refused the sign-in request. Start again.",
};

type Posted = { readonly ok: true; readonly status: number; readonly body: unknown };

function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Form fields go in the body, never the URL, so no code or token lands in a URL log
async function post(
  oauthFetch: typeof fetch,
  url: string,
  fields: Record<string, string>,
): Promise<Posted | GithubFailure> {
  const secrets = [fields.device_code, fields.refresh_token];
  try {
    const response = await oauthFetch(url, {
      method: "POST",
      headers: { accept: "application/json" },
      body: new URLSearchParams(fields),
    });
    return { ok: true, status: response.status, body: readJson(await response.text()) };
  } catch (error) {
    return netFailure(error, secrets);
  }
}

function safeCode(code: string): string {
  return ERROR_CODE.test(code) ? code : "unknown_error";
}

function grantFrom(reply: z.infer<typeof grantReply>): TokenGrant {
  return {
    accessToken: reply.access_token,
    ...(reply.refresh_token === undefined ? {} : { refreshToken: reply.refresh_token }),
    ...(reply.expires_in === undefined ? {} : { expiresIn: reply.expires_in }),
    ...(reply.refresh_token_expires_in === undefined
      ? {}
      : { refreshExpiresIn: reply.refresh_token_expires_in }),
  };
}

function unexpected(status: number): GithubFailure {
  return failure("upstream", `GitHub's sign-in answered with HTTP ${status}. ${MESSAGES.shape}`);
}

// DESIGN.md §11.4, step 1: only the public client ID is sent, never a secret
export async function requestDeviceCode(
  oauthFetch: typeof fetch,
  clientId: string,
): Promise<DeviceCode | GithubFailure> {
  const posted = await post(oauthFetch, DEVICE_CODE_URL, { client_id: clientId });
  if (!posted.ok) return posted;
  const reply = deviceCodeReply.safeParse(posted.body);
  if (reply.success) {
    const { device_code, user_code, verification_uri, expires_in, interval } = reply.data;
    return {
      ok: true,
      deviceCode: device_code,
      userCode: user_code,
      verificationUri: verification_uri,
      expiresIn: expires_in,
      interval: interval ?? null,
    };
  }
  const refused = errorReply.safeParse(posted.body);
  if (!refused.success) return unexpected(posted.status);
  const code = safeCode(refused.data.error);
  const message = FAILED_MESSAGES[code] ?? `GitHub refused to start the sign-in (${code}).`;
  return failure("upstream", message);
}

// DESIGN.md §11.4, step 3: one poll; the caller keeps the interval
export async function pollAccessToken(
  oauthFetch: typeof fetch,
  clientId: string,
  deviceCode: string,
): Promise<PollAnswer> {
  const fields = { client_id: clientId, device_code: deviceCode, grant_type: DEVICE_GRANT };
  const posted = await post(oauthFetch, TOKEN_URL, fields);
  if (!posted.ok) return { kind: "unreachable", failure: posted };
  const granted = grantReply.safeParse(posted.body);
  if (granted.success) return { kind: "granted", grant: grantFrom(granted.data) };
  const refused = errorReply.safeParse(posted.body);
  if (!refused.success) {
    if (posted.status >= 500) return { kind: "unreachable", failure: unexpected(posted.status) };
    return { kind: "failed", code: "unexpected_answer", message: MESSAGES.shape };
  }
  const code = safeCode(refused.data.error);
  switch (code) {
    case "authorization_pending":
      return { kind: "pending" };
    case "slow_down":
      return { kind: "slow_down", interval: refused.data.interval ?? null };
    // GitHub's docs name this both ways
    case "expired_token":
    case "token_expired":
      return { kind: "expired" };
    case "access_denied":
      return { kind: "denied" };
    default: {
      const message = FAILED_MESSAGES[code] ?? `GitHub ended the sign-in (${code}). Start again.`;
      return { kind: "failed", code, message };
    }
  }
}

// DESIGN.md §11.4: device-flow tokens refresh with the client ID alone
export async function refreshAccessToken(
  oauthFetch: typeof fetch,
  clientId: string,
  refreshToken: string,
): Promise<RefreshAnswer> {
  const fields = { client_id: clientId, grant_type: "refresh_token", refresh_token: refreshToken };
  const posted = await post(oauthFetch, TOKEN_URL, fields);
  if (!posted.ok) return { kind: "unreachable", failure: posted };
  const granted = grantReply.safeParse(posted.body);
  if (granted.success) return { kind: "granted", grant: grantFrom(granted.data) };
  const refused = errorReply.safeParse(posted.body);
  if (refused.success) return { kind: "rejected", code: safeCode(refused.data.error) };
  return { kind: "unreachable", failure: unexpected(posted.status) };
}
