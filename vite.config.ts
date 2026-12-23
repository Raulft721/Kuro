import { defineConfig } from "vite";

// Configuración pensada para Tauri: puerto fijo y sin limpiar la consola.
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: "es2022", outDir: "dist" },
});
