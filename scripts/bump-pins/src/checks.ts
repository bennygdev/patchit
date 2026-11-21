export type CheckName =
  | "pins-file"
  | "release"
  | "stable"
  | "age"
  | "downgrade"
  | "immutable"
  | "assets"
  | "download"
  | "local-hash"
  | "github-digest"
  | "project-sha256"
  | "signature"
  | "binary"
  | "pin"
  | "verifier";

// "refused": the release or file breaks a rule; "error": the check couldn't run at all
export type Severity = "refused" | "error";

export type CheckFailure = {
  ok: false;
  check: CheckName;
  severity: Severity;
  message: string;
};

export type Outcome<T> = { ok: true; value: T } | CheckFailure;

export type Log = (line: string) => void;

export const EXIT_OK = 0;
export const EXIT_REFUSED = 1;
export const EXIT_USAGE = 2;
export const EXIT_ERROR = 3;

export function ok<T>(value: T): Outcome<T> {
  return { ok: true, value };
}

export function refused(check: CheckName, message: string): CheckFailure {
  return { ok: false, check, severity: "refused", message };
}

export function errored(check: CheckName, message: string): CheckFailure {
  return { ok: false, check, severity: "error", message };
}

export function passed(log: Log, check: CheckName, detail: string): void {
  log(`  ok      ${check}: ${detail}`);
}

export function failed(log: Log, failure: CheckFailure): void {
  const label = failure.severity === "refused" ? "FAILED " : "ERROR  ";
  log(`  ${label} ${failure.check}: ${failure.message}`);
}

export function exitCodeFor(failures: readonly CheckFailure[]): number {
  if (failures.some((failure) => failure.severity === "refused")) return EXIT_REFUSED;
  return failures.length > 0 ? EXIT_ERROR : EXIT_OK;
}

export function shortHash(hex: string): string {
  return `${hex.slice(0, 12)}…`;
}
