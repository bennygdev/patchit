import { z } from "zod";
import type { PlatformName } from "./pins.ts";

export type HostInfo = { platform: string; arch: string; glibc: boolean };

const OS_NAMES: Record<string, string> = { win32: "win", linux: "linux", darwin: "mac" };
const ARCH_NAMES: Record<string, string> = { x64: "x64", arm64: "arm64" };

const LABELS: Record<PlatformName, string> = {
  "win-x64": "Windows x64",
  "win-arm64": "Windows on Arm",
  "linux-x64": "Linux x64",
  "linux-arm64": "Linux Arm64",
  "mac-x64": "macOS on Intel",
  "mac-arm64": "macOS on Apple silicon",
};

// DESIGN.md §4.6: anything else (FreeBSD, 32-bit, musl) has no scanners
export function platformName(host: HostInfo): PlatformName | null {
  const os = OS_NAMES[host.platform];
  const arch = ARCH_NAMES[host.arch];
  if (os === undefined || arch === undefined) return null;
  if (os === "linux" && !host.glibc) return null;
  const name = `${os}-${arch}`;
  return isPlatformName(name) ? name : null;
}

function isPlatformName(name: string): name is PlatformName {
  return Object.hasOwn(LABELS, name);
}

export function platformLabel(name: PlatformName): string {
  return LABELS[name];
}

const report = z.object({ header: z.object({ glibcVersionRuntime: z.string().optional() }) });

// Node's diagnostic report names the glibc it runs on; musl builds of Node leave it out
export function currentHost(): HostInfo {
  const parsed = report.safeParse(process.report.getReport());
  const glibc = parsed.success && parsed.data.header.glibcVersionRuntime !== undefined;
  return { platform: process.platform, arch: process.arch, glibc };
}
