import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  define: {
    __WORKSPACE_FEATURES_ENABLED__: "false",
    __VISUAL_FEATURES_ENABLED__: "false"
  },
  build: {
    emptyOutDir: true,
    rollupOptions: {
      input: {
        sidepanel: "index.html",
        background: "src/extension/background/serviceWorker.ts"
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === "background" ? "service-worker.js" : "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]"
      }
    }
  }
});
