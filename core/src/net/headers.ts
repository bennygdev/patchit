// DESIGN.md §17.1: a hop to another origin keeps only these; every credential header is dropped
export const CROSS_ORIGIN_HEADERS: readonly string[] = Object.freeze([
  "accept",
  "accept-encoding",
  "accept-language",
]);

export const CREDENTIAL_HEADERS: readonly string[] = Object.freeze([
  "authorization",
  "proxy-authorization",
  "cookie",
  "x-api-key",
  "x-goog-api-key",
  "api-key",
]);

// The AI SDKs add x-stainless-* headers with the OS, CPU and runtime version
const PLATFORM_HEADER_PREFIX = "x-stainless-";

export function firstHopHeaders(caller: Headers, userAgent: string): Headers {
  const headers = new Headers();
  for (const [name, value] of caller) {
    if (!name.startsWith(PLATFORM_HEADER_PREFIX)) headers.append(name, value);
  }
  headers.set("user-agent", userAgent);
  return headers;
}

export function crossOriginHeaders(previous: Headers, userAgent: string): Headers {
  const headers = new Headers();
  for (const [name, value] of previous) {
    if (CROSS_ORIGIN_HEADERS.includes(name)) headers.append(name, value);
  }
  headers.set("user-agent", userAgent);
  return headers;
}

export function carriesCredentials(headers: Headers): boolean {
  return CREDENTIAL_HEADERS.some((name) => headers.has(name));
}
