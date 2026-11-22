import { bareVersion } from "@patchit/core/findings/format";
import type { ScannerService } from "../services/scanners.ts";

type Scanners = Pick<ScannerService, "installable" | "doctor" | "ensureInstalled">;

// DESIGN.md §4.3: npx installs missing scanners at start-up, verified, and says what it's doing
export async function installMissingScanners(
  scanners: Scanners,
  write: (line: string) => void,
): Promise<void> {
  if (!scanners.installable) return;
  const before = await scanners.doctor();
  for (const s of before.scanners) {
    if (s.state === "not_available") write(`Skipping ${s.tool}: ${s.message ?? "no build here."}`);
    if (s.state === "changed") write(`${s.tool}: ${s.message ?? "changed since install."}`);
  }
  const missing = before.scanners.filter(
    (s) => s.state === "not_installed" || s.state === "failed",
  );
  if (missing.length === 0) return;

  const names = missing.map((s) => `${s.tool} ${bareVersion(s.version)}`).join(", ");
  write(`Installing scanners for ${before.platform}: ${names}. This happens once.`);
  await scanners.ensureInstalled();
  const after = await scanners.doctor();
  let failed = false;
  for (const { tool, version } of missing) {
    const now = after.scanners.find((s) => s.tool === tool);
    if (now?.state === "ok")
      write(`  ${tool} ${bareVersion(version)}: downloaded, SHA-256 matches its pin.`);
    else failed = true;
  }
  if (failed) write("Some scanners didn't install. Reinstall scanners in Settings tries again.");
  else write("Scanners ready.");
}
