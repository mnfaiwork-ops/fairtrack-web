import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Plugin Tauri dari kode Lead diarahkan ke padanan browser di src/web/tauri, supaya halaman
// yang dipindah tidak perlu diubah (keputusan Fai 21 Okt: UI dan fitur sama, backend saja).
const shim = (name: string) => fileURLToPath(new URL(`./src/web/tauri/${name}.ts`, import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "/app/",
  resolve: {
    alias: {
      "@tauri-apps/plugin-sql": shim("plugin-sql"),
      "@tauri-apps/plugin-fs": shim("plugin-fs"),
      "@tauri-apps/plugin-dialog": shim("plugin-dialog"),
      "@tauri-apps/plugin-process": shim("plugin-process"),
      "@tauri-apps/plugin-updater": shim("plugin-updater"),
      "@tauri-apps/plugin-http": shim("plugin-http"),
      "@tauri-apps/api/core": shim("api-core"),
      "@tauri-apps/api/path": shim("api-path"),
      "@tauri-apps/api/app": shim("api-app"),
    },
  },
  build: {
    outDir: "../public/app",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
});
