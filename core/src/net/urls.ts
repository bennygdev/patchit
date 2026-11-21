// DESIGN.md §10.1 and §17.1: plain http is allowed only to these hosts
export const LOOPBACK_HTTP_HOSTS: readonly string[] = Object.freeze([
  "127.0.0.1",
  "localhost",
  "[::1]",
  "host.docker.internal",
]);

const OLLAMA_HOSTS: readonly string[] = Object.freeze(["127.0.0.1", "host.docker.internal"]);

export type UrlProblem = "bad_url" | "url_credentials" | "scheme_not_allowed";

export type UrlCheck = { ok: true; url: URL } | { ok: false; problem: UrlProblem };

export type BaseUrlCheck = { ok: true; origin: string } | { ok: false; reason: string };

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const AUTHORITY = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/;

// The URL parser silently drops tabs, newlines and edge spaces, and reads \ as /
export function hasUnsafeCharacter(raw: string): boolean {
  for (let index = 0; index < raw.length; index++) {
    const code = raw.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

export function hasScheme(raw: string): boolean {
  return SCHEME.test(raw);
}

function asciiLowerCase(text: string): string {
  return text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

// The host must be written as the parser stores it: no 2130706433, 0x7f.1, [0::1], IDN or %2e
function hasPlainAuthority(raw: string, url: URL): boolean {
  const written = AUTHORITY.exec(raw)?.[1];
  if (written === undefined) return false;
  const host = asciiLowerCase(written);
  if (host === url.host) return true;
  const defaultPort = url.protocol === "https:" ? "443" : "80";
  return url.port === "" && host === `${url.hostname}:${defaultPort}`;
}

export function parsePlainUrl(raw: string): UrlCheck {
  if (hasUnsafeCharacter(raw)) return { ok: false, problem: "bad_url" };
  const url = URL.parse(raw);
  if (url === null) return { ok: false, problem: "bad_url" };
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, problem: "scheme_not_allowed" };
  }
  if (url.username !== "" || url.password !== "") return { ok: false, problem: "url_credentials" };
  if (!hasPlainAuthority(raw, url)) return { ok: false, problem: "bad_url" };
  if (url.protocol === "http:" && !LOOPBACK_HTTP_HOSTS.includes(url.hostname)) {
    return { ok: false, problem: "scheme_not_allowed" };
  }
  return { ok: true, url };
}

const BASE_URL_REASONS: Readonly<Record<UrlProblem, string>> = {
  bad_url:
    "Write the full address, starting with https:// or http://, with the host spelt plainly.",
  url_credentials: "Remove the user name and password from the address.",
  scheme_not_allowed:
    "Use an https:// address, or http:// to 127.0.0.1, localhost, [::1] or host.docker.internal.",
};

const OLLAMA_REASON = "Use http://127.0.0.1:<port>/v1/ or http://host.docker.internal:<port>/v1/.";

export function checkCompatibleBaseUrl(raw: string): BaseUrlCheck {
  const checked = parsePlainUrl(raw);
  if (!checked.ok) return { ok: false, reason: BASE_URL_REASONS[checked.problem] };
  return { ok: true, origin: checked.url.origin };
}

// DESIGN.md §10.1: Ollama may change only its port, or use host.docker.internal
export function checkOllamaBaseUrl(raw: string): BaseUrlCheck {
  const checked = parsePlainUrl(raw);
  if (!checked.ok) {
    const plain = checked.problem === "scheme_not_allowed";
    return { ok: false, reason: plain ? OLLAMA_REASON : BASE_URL_REASONS[checked.problem] };
  }
  const { protocol, hostname, origin } = checked.url;
  if (protocol !== "http:" || !OLLAMA_HOSTS.includes(hostname)) {
    return { ok: false, reason: OLLAMA_REASON };
  }
  return { ok: true, origin };
}
