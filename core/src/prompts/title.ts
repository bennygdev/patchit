import { maliciousId } from "../findings/tier.ts";
import { code, nameKind } from "./values.ts";

export type TitleFinding = {
  ids: readonly string[];
  package: { ecosystem: string; name: string; version: string; malicious: boolean } | null;
};

export function isMaliciousUnit(findings: readonly TitleFinding[]): boolean {
  return findings.some((f) => f.package?.malicious === true || maliciousId(f) !== null);
}

export function unitPath(key: string): string {
  return key.startsWith("file:") ? key.slice("file:".length) : "";
}

// DESIGN.md §9.2 titles; `hidePath` gives DESIGN.md §10.5's "Fix a file" for training tiers
export function promptTitle(
  unit: { kind: "package" | "file"; key: string },
  findings: readonly TitleFinding[],
  options: { hidePath?: boolean } = {},
): string {
  if (unit.kind === "file") {
    return options.hidePath === true
      ? "Fix a file"
      : `Fix ${code("path", unitPath(unit.key), "a file")}`;
  }
  const pkg = findings.find((f) => f.package !== null)?.package ?? null;
  if (pkg === null) return "Fix a package";
  const name = code(nameKind(pkg.ecosystem), pkg.name, "a package");
  if (isMaliciousUnit(findings)) return `Remove ${name} (malicious)`;
  const version = code("version", pkg.version, "");
  const ecosystem = code("ecosystem", pkg.ecosystem, "");
  return `Upgrade ${name}${version === "" ? "" : ` ${version}`}${ecosystem === "" ? "" : ` in ${ecosystem}`}`;
}
