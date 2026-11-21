import { PrototypePanel } from "../../components/prototype-panel.tsx";
import { createConnection } from "../connection.ts";
import type { ApiSetup } from "../setup.ts";
import { createFakeClient } from "./client.ts";
import { setScenario } from "./scenario.ts";

const empty = new Uint8Array();

// A sample folder stands in for a picked one, so the prototype reads no real files
const sampleFolder = {
  label: "marketing-site",
  files: Array.from({ length: 412 }, (_, i) => ({
    path: `src/file-${i}.ts`,
    bytes: 7_400,
    read: async () => empty,
  })),
  skipped: ["node_modules", ".git", "dist"],
};

export function createFakeSetup(): ApiSetup {
  return {
    client: createFakeClient(),
    connection: createConnection(),
    prototype: {
      Panel: PrototypePanel,
      fixLane: () => setScenario({ scan: "clean" }),
      sampleFolder,
    },
  };
}
