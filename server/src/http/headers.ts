// DESIGN.md §13.6: the policy and headers every response carries
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join("; ");

export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "content-security-policy": CONTENT_SECURITY_POLICY,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
});

export const NO_STORE = "no-store";

// Anything under /api, however its slashes or letters are written, needs the session
export function isApiPath(path: string): boolean {
  return /^\/+api(?:\/|$)/i.test(path);
}

// DESIGN.md §13.5: no CORS header ever leaves, even if a route sets one by mistake
export function secureHeaders(headers: Headers, api: boolean): void {
  const cors = [...headers.keys()].filter((name) => name.startsWith("access-control-"));
  for (const name of cors) headers.delete(name);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  if (api || !headers.has("cache-control")) headers.set("cache-control", NO_STORE);
}
