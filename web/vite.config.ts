import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type ProxyOptions } from "vite";

const DEV_PORT = 5280;
const SERVER = `http://127.0.0.1:${process.env.PATCHIT_PORT ?? "7824"}`;
const DEV_ORIGINS = new Set([`http://localhost:${DEV_PORT}`, `http://127.0.0.1:${DEV_PORT}`]);

// DESIGN.md §13.2–13.3: the server takes only its own Host and Origin, so the dev proxy sends
// them for this page alone; any other page's Origin goes through as it is, and is refused
const toServer: ProxyOptions = {
  target: SERVER,
  changeOrigin: true,
  configure(proxy) {
    proxy.on("proxyReq", (request, incoming) => {
      const origin = incoming.headers.origin;
      if (origin !== undefined && DEV_ORIGINS.has(origin)) request.setHeader("origin", SERVER);
    });
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: DEV_PORT,
    strictPort: true,
    // The API, and the printed link's /?token= so the session cookie is set for this page
    proxy: { "/api": toServer, "^/\\?token=": toServer },
  },
  build: {
    // The server's CSP takes files only, never data: fonts or inline code (DESIGN.md §13.6)
    assetsInlineLimit: 0,
    // One bundle served from localhost; splitting it buys nothing here
    chunkSizeWarningLimit: 1200,
  },
});
