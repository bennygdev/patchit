import { isIPv4, isIPv6 } from "node:net";

const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#]+@/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const IPV4 = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d]|\.\d)/g;
// An IPv4 tail (::ffff:192.0.2.1) is tried first, so no part of the address is left behind
const V6_WITH_V4 = String.raw`(?:[0-9A-Fa-f]{0,4}:){2,6}\d{1,3}(?:\.\d{1,3}){3}(?!\w|\.\d)`;
const V6_PLAIN = String.raw`(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![\w:])`;
const IPV6 = new RegExp(String.raw`(?<![\w:.])(?:${V6_WITH_V4}|${V6_PLAIN})`, "g");

const ipv6 = (candidate: string) =>
  /[0-9A-Fa-f]/.test(candidate) && isIPv6(candidate) ? "[IP]" : candidate;

// DESIGN.md §10.4 step 4, on repository text only: URL credentials first, as they hold an @
export function maskLine(line: string): string {
  return line
    .replace(URL_CREDENTIALS, "$1[REDACTED:url-credentials]@")
    .replace(EMAIL, "[EMAIL]")
    .replace(IPV6, ipv6)
    .replace(IPV4, (candidate) => (isIPv4(candidate) ? "[IP]" : candidate));
}
