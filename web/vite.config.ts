import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { mockApiPlugin } from "./scripts/mock/plugin";

const useMock = process.env.VITE_MOCK === "1";

export default defineConfig({
  plugins: [
    react({ babel: { plugins: ["babel-plugin-react-compiler"] } }),
    tailwindcss(),
    ...(useMock ? [mockApiPlugin()] : []),
  ],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  build: {
    // The heavy chunks (charts, diagrams, syntax grammars) load only where they are used.
    chunkSizeWarningLimit: 2500,
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: true,
    ...(useMock
      ? {}
      : {
          proxy: {
            "/api": { target: "http://127.0.0.1:7070", changeOrigin: true, timeout: 0 },
            "/healthz": "http://127.0.0.1:7070",
            "/openapi.json": "http://127.0.0.1:7070",
            "/docs": "http://127.0.0.1:7070",
          },
        }),
  },
});
