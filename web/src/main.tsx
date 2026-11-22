import { CSPProvider } from "@base-ui/react/csp-provider";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiProvider } from "@/api/provider";
import { createQueryClient } from "@/api/query-client";
import { type ApiSetup, createRealSetup } from "@/api/setup";
import { TooltipProvider } from "@/components/ui/tooltip";
import { App } from "./app";
// Bundled with their wdth axis, so the CSP's font-src 'self' holds (DESIGN.md §13.6)
import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/martian-mono/wdth.css";
import "./index.css";

// The fake client is built in only with vite --mode fake; other builds leave it out entirely
async function chooseSetup(): Promise<ApiSetup> {
  if (import.meta.env.MODE === "fake") {
    const { createFakeSetup } = await import("@/api/fake/setup");
    return createFakeSetup();
  }
  return createRealSetup();
}

function render(setup: ApiSetup) {
  const root = document.getElementById("root");
  if (!root) return;
  createRoot(root).render(
    <StrictMode>
      {/* The CSP refuses inline style tags; index.css holds what Base UI would inject */}
      <CSPProvider disableStyleElements>
        <ApiProvider setup={setup}>
          <QueryClientProvider client={createQueryClient()}>
            <TooltipProvider delay={300}>
              <App />
            </TooltipProvider>
          </QueryClientProvider>
        </ApiProvider>
      </CSPProvider>
    </StrictMode>,
  );
}

void chooseSetup().then(render);
