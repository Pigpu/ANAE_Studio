import { fileURLToPath } from "node:url";
import { startHarness } from "../m2-r-07-09/tools/harness.mjs";
const results = new URL("./results/", import.meta.url);
const harness = await startHarness({
  vitePort: 5191, chromePort: 9354,
  logDir: fileURLToPath(new URL("dsp-logs/", results)),
  profileDir: fileURLToPath(new URL("dsp-profile/", results)),
});
try {
  await import("../../tests/dsp-baseline/run.mjs");
} finally {
  await harness.close();
}
