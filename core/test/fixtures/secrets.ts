// Token-shaped test values are joined at run time, so no source line holds one whole
export const fakeSecret = (...parts: readonly string[]): string => parts.join("");

export const credentialUrl = (scheme: string, user: string, password: string, rest: string) =>
  [scheme, "://", user, ":", password, "@", rest].join("");
