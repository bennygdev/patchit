import type { ScannerTool } from "../api/common.ts";
import type { PromptFinding, PromptScan } from "./inputs.ts";
import { CHECKS_HEAD, CHECKS_NOT_INSTALLED, CONFIG_LINE, RESCAN_LINES } from "./rules.ts";
import { resolveCheck } from "./steps/lockfiles.ts";
import { lockfilesOf } from "./steps/package.ts";
import { keptOutOfGit, secretStatesOf } from "./steps/secret.ts";
import { cmd, cmdOrLeftOut, val } from "./values.ts";

type Checks = { commands: string[]; scanners: Set<ScannerTool> };

// DESIGN.md §9.7: patchit's own scanner commands, scoped to the unit
function scannerChecks(
  kind: "package" | "file",
  path: string,
  listed: readonly PromptFinding[],
): Checks {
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
    const scanners = new Set<ScannerTool>(osv.length > 0 ? ["osv-scanner"] : []);
    return { commands: [...osv, ...new Set(resolve)], scanners };
  }
  const file = val("path", path);
  const checks: Checks = { commands: [], scanners: new Set() };
  if (keptOutOfGit(path, secretStatesOf(listed))) {
    checks.commands.push(cmdOrLeftOut(cmd`git check-ignore -v ${file}`));
  } else if (listed.some((p) => p.finding.kind === "secret")) {
    checks.commands.push(
      cmdOrLeftOut(cmd`betterleaks dir --redact=100 --no-banner --ignore-gitleaks-allow ${file}`),
    );
    checks.scanners.add("betterleaks");
  }
  if (listed.some((p) => p.finding.kind === "workflow")) {
    checks.commands.push(
      cmdOrLeftOut(cmd`zizmor --offline --no-config --no-ignores --persona=pedantic ${file}`),
    );
  }
  return checks;
}

// The config line only when a check runs a scanner that reads such files: zizmor's has --no-config
export function checksBlock(
  kind: "package" | "file",
  path: string,
  listed: readonly PromptFinding[],
  scan: PromptScan,
): string {
  const checks = scannerChecks(kind, path, listed);
  const commands = checks.commands.map((c, i) => `${i + 1}. ${c}`);
  const lines = [CHECKS_HEAD, ...commands, CHECKS_NOT_INSTALLED];
  if (scan.repoConfigs.some((c) => checks.scanners.has(c.scanner))) lines.push(CONFIG_LINE);
  lines.push(RESCAN_LINES[scan.source.kind]);
  return `<checks>\n${lines.join("\n")}\n</checks>`;
}
