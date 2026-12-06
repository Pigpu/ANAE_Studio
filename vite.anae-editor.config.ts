import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { createLocalModelRoutes } from "./services/api/src/local-model-settings.ts";
import { windowsCredentialProtection } from "./services/api/src/windows-model-credentials.ts";

export default defineConfig({
  root: fileURLToPath(new URL("./apps/anae-editor", import.meta.url)),
  cacheDir: fileURLToPath(new URL("./node_modules/.vite-editor", import.meta.url)),
  plugins: [
    vue(),
    {
      name: "anae-local-model-settings",
      async configureServer(server) {
        if (server.config.mode !== "local-agent") return;
        const directory = join(process.env.LOCALAPPDATA ?? homedir(), "ANAE");
        const protection = windowsCredentialProtection();
        const routes = await createLocalModelRoutes({
          settingsFile: join(directory, "model-settings-v1.json"),
          ...(protection === undefined ? {} : { protection }),
        });
        server.middlewares.use((req, res, next) => { void routes(req, res, next); });
      },
    },
  ],
  server: {
    port: 5173,
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL(".", import.meta.url))] },
  },
});
