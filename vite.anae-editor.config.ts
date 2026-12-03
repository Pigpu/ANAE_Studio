import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

export default defineConfig({
  root: fileURLToPath(new URL("./apps/anae-editor", import.meta.url)),
  cacheDir: fileURLToPath(new URL("./node_modules/.vite-editor", import.meta.url)),
  plugins: [vue()],
  server: {
    port: 5173,
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL(".", import.meta.url))] },
  },
});
