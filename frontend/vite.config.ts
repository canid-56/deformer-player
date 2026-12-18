import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { mockApi } from "./mock/mockApi";

// `npm run dev`      -> proxies /api to the FastAPI backend (127.0.0.1:8000)
// `npm run dev:mock` -> serves /api from an in-process mock (no Python needed)
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === "mock" ? [mockApi()] : [])],
  server: {
    port: 5173,
    proxy: mode === "mock" ? undefined : { "/api": "http://127.0.0.1:8000" },
  },
  build: { outDir: "dist" },
}));
