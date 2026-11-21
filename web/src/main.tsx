import { CSPProvider } from "@base-ui/react/csp-provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createFakeClient } from "@/api/fake/client";
import { ApiProvider } from "@/api/provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { App } from "./app";
import "./index.css";

// The prototype runs on fake data; the real client takes this place later
const api = createFakeClient();
const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, staleTime: 5_000 } },
});

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      {/* The CSP refuses inline style tags; index.css holds what Base UI would inject */}
      <CSPProvider disableStyleElements>
        <ApiProvider client={api}>
          <QueryClientProvider client={queryClient}>
            <TooltipProvider delay={300}>
              <App />
            </TooltipProvider>
          </QueryClientProvider>
        </ApiProvider>
      </CSPProvider>
    </StrictMode>,
  );
}
