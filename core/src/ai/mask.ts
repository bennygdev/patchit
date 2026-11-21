import { isIPv4, isIPv6 } from "node:net";

const URL_CREDENTIALS = /\b([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^\s/?#@]+@/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// Candidates only: node:net decides, so times like 12:30:45 and versions stay as they are
const IPV6_CANDIDATE = /(?<![\w:.])[0-9A-Fa-f:.]*:[0-9A-Fa-f:.]*:[0-9A-Fa-f:.]*(?![\w:])/g;
const IPV4_CANDIDATE = /(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w.])/g;

// DESIGN.md §10.4 step 4, for repository text only: advisories keep their addresses
export function maskRepoText(text: string): string {
  return text
    .replace(URL_CREDENTIALS, "$1[REDACTED:url-credentials]@")
    .replace(EMAIL, "[EMAIL]")
    .replace(IPV6_CANDIDATE, (m) => (isIPv6(m) ? "[IP]" : m))
    .replace(IPV4_CANDIDATE, (m) => (isIPv4(m) ? "[IP]" : m));
}
