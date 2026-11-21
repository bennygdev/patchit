import { type Pins, TOOL_NAMES, type ToolName } from "./pins.ts";
import { type HostInfo, platformName } from "./platform.ts";
import { verifyInstalled } from "./verify.ts";

export type ScannerState =
  | "ok"
  | "not_installed"
  | "installing"
  | "not_available"
  | "changed"
  | "failed";

export type ScannerHealth = {
  tool: ToolName;
  version: string;
  state: ScannerState;
  message: string | null;
};

// What the server knows about installs it's running or that last failed
export type InstallActivity = {
  installing: ReadonlySet<ToolName>;
  lastErrors: ReadonlyMap<ToolName, string>;
};

export type ScannerDoctorRequest = {
  pins: Pins;
  host: HostInfo;
  scannersDir: string;
  activity?: InstallActivity;
};

// DESIGN.md §4.8: reports each scanner without changing anything
export async function scannerDoctor(
  req: ScannerDoctorRequest,
): Promise<{ platform: string; scanners: ScannerHealth[] }> {
  const platform = platformName(req.host);
  const scanners = await Promise.all(
    TOOL_NAMES.map(async (tool): Promise<ScannerHealth> => {
      const version = req.pins.tools[tool].version;
      if (req.activity?.installing.has(tool)) {
        return { tool, version, state: "installing", message: "Downloading and checking." };
      }
      const check = await verifyInstalled({
        pins: req.pins,
        tool,
        platform,
        scannersDir: req.scannersDir,
      });
      if (check.state === "ok") return { tool, version, state: "ok", message: null };
      const lastError = req.activity?.lastErrors.get(tool);
      if (check.state === "not_installed" && lastError !== undefined) {
        return { tool, version, state: "failed", message: lastError };
      }
      return { tool, version, state: check.state, message: check.message };
    }),
  );
  return { platform: platform ?? hostName(req.host), scanners };
}

function hostName(host: HostInfo): string {
  return `${host.platform}-${host.arch}${host.platform === "linux" && !host.glibc ? "-musl" : ""}`;
}
