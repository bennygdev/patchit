import type { PromptFinding, PromptScan } from "./inputs.ts";
import { CHECKS_HEAD, CHECKS_NOT_INSTALLED, CONFIG_LINE, RESCAN_LINES } from "./rules.ts";
import { resolveCheck } from "./steps/lockfiles.ts";
import { lockfilesOf } from "./steps/package.ts";
import { cmd, cmdOrLeftOut, val } from "./values.ts";

// DESIGN.md §9.7: patchit's own scanner commands, scoped to the unit
function scannerChecks(
  kind: "package" | "file",
  path: string,
  listed: readonly PromptFinding[],
): string[] {
  if (kind === "package") {
    const lockfiles = lockfilesOf(listed);
    const pkg = listed.find((p) => p.finding.package !== null)?.finding.package ?? null;
    const osv = lockfiles.map((p) =>
      cmdOrLeftOut(
        cmd`osv-scanner scan source --no-call-analysis=all --no-resolve --lockfile=${val("path", p)}`,
      ),
    );
    const resolve =
      pkg === null ? [] : lockfiles.flatMap((p) => resolveCheck(pkg.ecosystem, pkg.name, p) ?? []);
    return [...osv, ...new Set(resolve)];
  }
  const file = val("path", path);
  const checks: string[] = [];
  if (listed.some((p) => p.finding.kind === "secret")) {
    checks.push(
      cmdOrLeftOut(cmd`betterleaks dir --redact=100 --no-banner --ignore-gitleaks-allow ${file}`),
    );
  }
  if (listed.some((p) => p.finding.kind === "workflow")) {
    checks.push(cmdOrLeftOut(cmd`zizmor --offline --no-config --no-ignores ${file}`));
  }
  return checks;
}

export function checksBlock(
  kind: "package" | "file",
  path: string,
  listed: readonly PromptFinding[],
  scan: PromptScan,
): string {
  const commands = scannerChecks(kind, path, listed).map((c, i) => `${i + 1}. ${c}`);
  const lines = [CHECKS_HEAD, ...commands, CHECKS_NOT_INSTALLED];
  if (scan.repoConfigs.length > 0) lines.push(CONFIG_LINE);
  lines.push(RESCAN_LINES[scan.source.kind]);
  return `<checks>\n${lines.join("\n")}\n</checks>`;
}
