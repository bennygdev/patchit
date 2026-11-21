import { fileURLToPath } from "node:url";
import { loadPins } from "@patchit/core/scanners/install/pins";
import { runPatchit } from "./start/run.ts";
import { PATCHIT_VERSION } from "./version.ts";

// The source entry: the workspace's web/dist and core's own pins.json
process.exitCode = await runPatchit({
  version: PATCHIT_VERSION,
  webRoot: fileURLToPath(new URL("../../web/dist/", import.meta.url)),
  loadPins: () => loadPins(),
  installOnStart: false,
});
