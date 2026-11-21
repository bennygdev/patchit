export type NetErrorCode =
  | "bad_url"
  | "url_credentials"
  | "scheme_not_allowed"
  | "host_not_allowed"
  | "method_not_allowed"
  | "credentials_not_allowed"
  | "not_configured"
  | "redirect_not_allowed"
  | "insecure_redirect"
  | "too_many_redirects"
  | "timeout"
  | "too_large"
  | "network";

// DESIGN.md §17.1: messages name the purpose and host only, never a path, query or header
export class NetError extends Error {
  readonly code: NetErrorCode;
  readonly purpose: string;
  readonly host: string | null;

  constructor(code: NetErrorCode, purpose: string, host: string | null, message: string) {
    super(message);
    this.name = "NetError";
    this.code = code;
    this.purpose = purpose;
    this.host = host;
  }
}

const MAX_CAUSE_DEPTH = 8;

export function findNetError(error: unknown): NetError | null {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth++) {
    if (current instanceof NetError) return current;
    current = current.cause;
  }
  return null;
}
