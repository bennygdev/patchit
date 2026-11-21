import { PrototypePanel } from "../../components/prototype-panel.tsx";
import { createConnection } from "../connection.ts";
import type { ApiSetup } from "../setup.ts";
import { createFakeClient } from "./client.ts";
import { setScenario } from "./scenario.ts";

export function createFakeSetup(): ApiSetup {
  return {
    client: createFakeClient(),
    connection: createConnection(),
    prototype: {
      Panel: PrototypePanel,
      fixLane: () => setScenario({ scan: "clean" }),
    },
  };
}
