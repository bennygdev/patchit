import { fileURLToPath } from "node:url";
// Relative, not workspace links: a published package can't name the private workspace packages
import { loadPins } from "../../core/src/scanners/install/pins.ts";
import { runPatchit } from "../../server/src/start/run.ts";

// Replaced by the build with this package's version, so the bundle has one source of truth
declare const PATCHIT_PACKAGE_VERSION: string;

// The published entry: the bundle's own web/ and pins.json; missing scanners install at start-up
process.exitCode = await runPatchit({
  version: PATCHIT_PACKAGE_VERSION,
  webRoot: fileURLToPath(new URL("./web/", import.meta.url)),
  loadPins: () => loadPins(new URL("./pins.json", import.meta.url)),
  installOnStart: true,
});
