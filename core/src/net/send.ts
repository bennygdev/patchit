import { finalResponse } from "./body.ts";
import { NetError } from "./errors.ts";
import { carriesCredentials, crossOriginHeaders, firstHopHeaders } from "./headers.ts";
import { type RequestLife, type StartTimer, startLife } from "./life.ts";
import { MAX_REDIRECTS, type NetRule } from "./purposes.ts";
import { hasScheme, hasUnsafeCharacter, parsePlainUrl, type UrlProblem } from "./urls.ts";

export type SendDeps = {
  readonly fetch: typeof fetch;
  readonly userAgent: string;
  readonly startTimer: StartTimer;
};

type FetchInput = Parameters<typeof fetch>[0];

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const URL_MESSAGES: Readonly<Record<UrlProblem, string>> = {
  bad_url: "refused an address that isn't a plain, absolute URL",
  url_credentials: "refused an address with a user name or password in it",
  scheme_not_allowed: "refused an address that isn't https (plain http is only for local AI)",
};

function rawUrl(input: FetchInput): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function sameHostOtherScheme(origin: string, url: URL): boolean {
  const allowed = URL.parse(origin);
  return allowed?.hostname === url.hostname && allowed.protocol !== url.protocol;
}

// DESIGN.md §17.1: exact origins only, so look-alikes, other ports and IP spellings all fail
function checkFirstUrl(purpose: string, rule: NetRule, raw: string): URL {
  const checked = parsePlainUrl(raw);
  if (!checked.ok) {
    const message = `${purpose}: ${URL_MESSAGES[checked.problem]}.`;
    throw new NetError(checked.problem, purpose, null, message);
  }
  const { url } = checked;
  if (rule.origins.includes(url.origin)) return url;
  if (rule.origins.some((origin) => sameHostOtherScheme(origin, url))) {
    const message = `${purpose}: ${url.host} must be called with ${rule.origins.join(" or ")}.`;
    throw new NetError("scheme_not_allowed", purpose, url.hostname, message);
  }
  const message = `${purpose} may not call ${url.host}. patchit calls only its allowlisted hosts.`;
  throw new NetError("host_not_allowed", purpose, url.hostname, message);
}

function redirectRefused(purpose: string, from: URL, why: string): NetError {
  return new NetError("redirect_not_allowed", purpose, from.hostname, `${purpose}: ${why}.`);
}

// DESIGN.md §6.1, §4.3: each hop must land on one of the purpose's redirect targets
function checkRedirect(purpose: string, rule: NetRule, from: URL, location: string): URL {
  const host = from.hostname;
  if (hasUnsafeCharacter(location)) {
    throw redirectRefused(purpose, from, `${host} sent a redirect that isn't a plain URL`);
  }
  // A relative Location (EPSS sends one) resolves against the URL that answered
  const resolved = URL.parse(location, from.href);
  if (resolved === null) {
    throw redirectRefused(purpose, from, `${host} sent a redirect that isn't a URL`);
  }
  if (from.protocol === "https:" && resolved.protocol === "http:") {
    const message = `${purpose}: ${host} redirected from https to http, which patchit never follows.`;
    throw new NetError("insecure_redirect", purpose, host, message);
  }
  const checked = parsePlainUrl(hasScheme(location) ? location : resolved.href);
  if (!checked.ok) {
    throw redirectRefused(
      purpose,
      from,
      `${host} sent a redirect that ${URL_MESSAGES[checked.problem]}`,
    );
  }
  if (!rule.redirectTargets.includes(checked.url.origin)) {
    throw redirectRefused(
      purpose,
      from,
      `${host} redirected to ${checked.url.host}, which isn't allowed`,
    );
  }
  return checked.url;
}

async function hop(deps: SendDeps, life: RequestLife, request: Request): Promise<Response> {
  try {
    life.signal.throwIfAborted();
    return await life.race(deps.fetch(request));
  } catch (error) {
    throw life.failure(error);
  }
}

function callerRequest(purpose: string, input: FetchInput, url: URL, init?: RequestInit): Request {
  try {
    return new Request(input instanceof Request ? input : url.href, init);
  } catch {
    // undici's own message can quote a header value, and so a key
    throw new TypeError(`${purpose}: the request has a bad method, header or body.`);
  }
}

export async function send(
  purpose: string,
  rule: NetRule,
  input: FetchInput,
  init: RequestInit | undefined,
  deps: SendDeps,
): Promise<Response> {
  let url = checkFirstUrl(purpose, rule, rawUrl(input));
  // Built only after the check: Request's own error for user:pass would print the whole URL
  const caller = callerRequest(purpose, input, url, init);
  const method = caller.method;
  if (!rule.methods.some((allowed) => allowed === method)) {
    const message = `${purpose} may not send ${method} requests.`;
    throw new NetError("method_not_allowed", purpose, url.hostname, message);
  }
  let headers = firstHopHeaders(caller.headers, deps.userAgent);
  if (!rule.credentials && carriesCredentials(headers)) {
    const message = `${purpose} never sends credentials, so a request carrying one was refused.`;
    throw new NetError("credentials_not_allowed", purpose, url.hostname, message);
  }

  const life = startLife({
    purpose,
    host: url.hostname,
    callerSignal: caller.signal,
    timeoutMs: rule.timeoutMs,
    startTimer: deps.startTimer,
  });
  try {
    const hasBody = method !== "GET" && method !== "HEAD";
    const body = hasBody ? await life.race(caller.arrayBuffer()) : null;
    for (let redirects = 0; ; redirects++) {
      const request = new Request(url.href, {
        method,
        headers,
        body,
        signal: life.signal,
        redirect: "manual",
      });
      const response = await hop(deps, life, request);
      const location = REDIRECT_STATUSES.has(response.status)
        ? response.headers.get("location")
        : null;
      if (location === null) return finalResponse(response, life, purpose, rule.maxBytes);
      response.body?.cancel().catch(() => undefined);
      if (redirects >= MAX_REDIRECTS) {
        const message = `${purpose}: ${url.hostname} redirected more than ${MAX_REDIRECTS} times.`;
        throw new NetError("too_many_redirects", purpose, url.hostname, message);
      }
      if (hasBody) throw redirectRefused(purpose, url, `${method} requests are never redirected`);
      const next = checkRedirect(purpose, rule, url, location);
      // DESIGN.md §6.1, §11.3: credentials never follow a redirect to another origin
      if (next.origin !== url.origin) headers = crossOriginHeaders(headers, deps.userAgent);
      url = next;
      life.moveTo(url.hostname);
    }
  } catch (error) {
    life.abort(error);
    throw error;
  }
}
