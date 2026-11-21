const REDACTED = "[redacted]";
const MAX_TEXT = 500;
const MIN_SECRET = 4;
const TOKEN_SHAPES = /\b(?:gh[opsur]_|github_pat_)[A-Za-z0-9_]+/g;
const URLS = /\bhttps?:\/\/[^\s"'<>]*/gi;

// DESIGN.md §13.9: tokens, device codes and GitHub's links never reach a message or a log
export function scrub(text: string, secrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret !== undefined && secret.length >= MIN_SECRET) out = out.split(secret).join(REDACTED);
  }
  out = out.replace(TOKEN_SHAPES, REDACTED);
  out = out.replace(URLS, (link) => {
    const origin = URL.parse(link)?.origin;
    return origin === undefined || origin === "null" ? "[link]" : `${origin}/[link]`;
  });
  return out.length > MAX_TEXT ? `${out.slice(0, MAX_TEXT)}…` : out;
}

export function errorText(error: unknown, secrets: readonly (string | undefined)[]): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return scrub(text, secrets);
}
