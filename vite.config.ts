import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL("./apps/engine-lab", import.meta.url)),
  plugins: [vue()],
  server: {
    fs: {
      allow: ["./apps/engine-lab", "./packages", "./node_modules"].map((path) => (
        fileURLToPath(new URL(path, import.meta.url))
      )),
    },
  },
});
