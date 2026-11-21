// What an SDK may send besides the client's User-Agent (both SDKs send keys as Bearer tokens).
// They also read *_CUSTOM_HEADERS and add trace headers; none of those reach the provider
export const COMPATIBLE_HEADERS: readonly string[] = Object.freeze(["accept", "content-type"]);
export const BEARER_HEADERS: readonly string[] = Object.freeze([
  ...COMPATIBLE_HEADERS,
  "authorization",
]);
export const ANTHROPIC_HEADERS: readonly string[] = Object.freeze([
  ...BEARER_HEADERS,
  "anthropic-version",
]);

type Init = RequestInit | undefined;

function headersOf(input: Parameters<typeof fetch>[0], init: Init): Headers {
  const source = init?.headers ?? (input instanceof Request ? input.headers : undefined);
  try {
    return new Headers(source);
  } catch {
    // undici's own message quotes the bad value, which may be the key
    throw new TypeError("The AI request had a header patchit can't send.");
  }
}

export function sdkFetch(bound: typeof fetch, allowed: readonly string[]): typeof fetch {
  const keep = new Set(allowed);
  return async (input, init) => {
    const headers = new Headers();
    for (const [name, value] of headersOf(input, init)) {
      if (keep.has(name)) headers.append(name, value);
    }
    return bound(input, { ...init, headers });
  };
}
