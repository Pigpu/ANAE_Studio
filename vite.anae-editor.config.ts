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
    vue({
      template: {
        compilerOptions: {
          // The migration demo intentionally uses a literal <canvas-host> element.
          isCustomElement: (tag) => tag === "canvas-host",
        },
      },
    }),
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
  // M2.5-08a: the normal Studio homepage (`index.html`) is the FastAPI/Python
  // app. The old Web Audio editor keeps a clearly named comparison entry
  // (`web-audio.html`); the earlier migration page remains as an alias for the
  // existing 08 browser evidence.
  build: {
    rollupOptions: {
      input: {
        migration: "index.html",
        webAudio: "web-audio.html",
      },
    },
  },
});
