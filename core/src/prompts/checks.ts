import type { ScannerTool } from "../api/common.ts";
import type { PromptFinding, PromptScan } from "./inputs.ts";
import { CHECKS_HEAD, CHECKS_NOT_INSTALLED, CONFIG_LINE, RESCAN_LINES } from "./rules.ts";
import { lockfileText, resolveCheck } from "./steps/lockfiles.ts";
import { lockfilesOf } from "./steps/package.ts";
import { keptOutOfGit, secretStatesOf } from "./steps/secret.ts";
import { cmd, leftOutCheck, lit, safeValue, val } from "./values.ts";

type Checks = { commands: string[]; scanners: Set<ScannerTool> };

const BETTERLEAKS = "betterleaks dir --redact=100 --no-banner --ignore-gitleaks-allow";

// The nearest folder above `path` that passes §9.7's pattern; never the repository root, whose
// scan would report every other secret in the repository and drown this unit's result
export function nearestSafeFolder(path: string): string | null {
  const segments = path.split("/");
  for (let n = segments.length - 1; n >= 1; n--) {
    const folder = segments.slice(0, n).join("/");
    if (safeValue("path", folder) !== null) return folder;
  }
  return null;
}

// DESIGN.md §9.7: Betterleaks on the file, else on its nearest safe folder, else left out
function betterleaksCheck(path: string): string | null {
  const direct = cmd`${lit(BETTERLEAKS)} ${val("path", path)}`;
  if (direct !== null) return direct;
  const folder = nearestSafeFolder(path);
  const command = folder === null ? null : cmd`${lit(BETTERLEAKS)} ${val("path", folder)}`;
  if (folder === null || command === null) return null;
  return `${command}: patchit won't put this file's path in a command, so this checks its folder \`${folder}\`. Only results in the file named in <findings> count.`;
}

function packageChecks(listed: readonly PromptFinding[]): Checks {
  const lockfiles = lockfilesOf(listed);
  const pkg = listed.find((p) => p.finding.package !== null)?.finding.package ?? null;
  const scanners = new Set<ScannerTool>();
  const osv = lockfiles.map((l) => {
    const command = cmd`osv-scanner scan source --no-call-analysis=all --no-resolve --lockfile=${val("path", l.path)}`;
    if (command !== null) scanners.add("osv-scanner");
    return command ?? leftOutCheck(`the OSV-Scanner check for ${lockfileText(l.path, l.findings)}`);
  });
  const resolve =
    pkg === null
      ? []
      : lockfiles.flatMap((l) => resolveCheck(pkg.ecosystem, pkg.name, l.path, l.findings) ?? []);
  return { commands: [...osv, ...new Set(resolve)], scanners };
}

// DESIGN.md §9.7: patchit's own scanner commands, scoped to the unit
function scannerChecks(
  kind: "package" | "file",
  path: string,
  listed: readonly PromptFinding[],
): Checks {
  if (kind === "package") return packageChecks(listed);
  const file = val("path", path);
  const checks: Checks = { commands: [], scanners: new Set() };
  if (keptOutOfGit(path, secretStatesOf(listed))) {
    const ignored = cmd`git check-ignore -v ${file}`;
    checks.commands.push(ignored ?? leftOutCheck("the `git check-ignore` check"));
  } else if (listed.some((p) => p.finding.kind === "secret")) {
    const secrets = betterleaksCheck(path);
    if (secrets !== null) checks.scanners.add("betterleaks");
    checks.commands.push(secrets ?? leftOutCheck("the Betterleaks check"));
  }
  if (listed.some((p) => p.finding.kind === "workflow")) {
    const zizmor = cmd`zizmor --offline --no-config --no-ignores --persona=pedantic ${file}`;
    checks.commands.push(zizmor ?? leftOutCheck("the zizmor check"));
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
