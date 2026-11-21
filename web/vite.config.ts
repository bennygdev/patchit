import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: 5280,
    strictPort: true,
  },
  build: {
    // The server's CSP takes files only, never data: fonts or inline code (DESIGN.md §13.6)
    assetsInlineLimit: 0,
    // One bundle served from localhost; splitting it buys nothing here
    chunkSizeWarningLimit: 1200,
  },
});
