// SemVer 2.0.0 precedence, which OSV's SEMVER range type uses (npm, crates.io, Go)
export type SemVer = {
  readonly raw: string;
  readonly core: readonly [string, string, string];
  readonly pre: readonly string[];
};

const SEMVER =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
// OSV's looser reading: a missing minor or patch is 0, and pre-release parts may be empty
const LOOSE = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const MAX_VERSION_LENGTH = 100;

const trimZeros = (digits: string): string => digits.replace(/^0+(?=\d)/, "");

export function parseSemver(raw: string, options: { loose?: boolean } = {}): SemVer | null {
  if (raw.length > MAX_VERSION_LENGTH) return null;
  const m = (options.loose === true ? LOOSE : SEMVER).exec(raw);
  if (m === null) return null;
  const [, major = "", minor = "0", patch = "0", pre] = m;
  return {
    raw,
    core: [trimZeros(major), trimZeros(minor), trimZeros(patch)],
    pre: pre === undefined ? [] : pre.split("."),
  };
}

// Numbers of any length compare without overflow
function compareDigits(a: string, b: string): number {
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareIdentifier(a: string, b: string): number {
  const aNum = /^\d+$/.test(a);
  const bNum = /^\d+$/.test(b);
  if (aNum && bNum) return compareDigits(trimZeros(a), trimZeros(b));
  if (aNum !== bNum) return aNum ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareSemver(a: SemVer, b: SemVer): number {
  for (let i = 0; i < 3; i++) {
    const c = compareDigits(a.core[i] ?? "0", b.core[i] ?? "0");
    if (c !== 0) return c;
  }
  if (a.pre.length === 0 || b.pre.length === 0) {
    return a.pre.length === b.pre.length ? 0 : a.pre.length === 0 ? 1 : -1;
  }
  const n = Math.min(a.pre.length, b.pre.length);
  for (let i = 0; i < n; i++) {
    const c = compareIdentifier(a.pre[i] ?? "", b.pre[i] ?? "");
    if (c !== 0) return c;
  }
  return a.pre.length - b.pre.length;
}

// A breaking upgrade by caret rules: a new major, or a new minor while the major is 0
export function isMajorUpgrade(from: SemVer, to: SemVer): boolean {
  if (from.core[0] !== to.core[0]) return true;
  return from.core[0] === "0" && from.core[1] !== to.core[1];
}
