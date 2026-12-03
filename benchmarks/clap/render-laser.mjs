import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createInterface } from "node:readline";

const [labUrl, playwrightModule, chromePath, outputDirectory] = process.argv.slice(2);
const url = new URL(labUrl);
if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password) {
  throw new Error("Expected a local CLAP renderer URL on http://127.0.0.1.");
}

const { chromium } = createRequire(import.meta.url)(playwrightModule);
const browser = await chromium.launch({ executablePath: chromePath, timeout: 15000 });
try {
  const page = await browser.newPage();
  await page.goto(url.href, { timeout: 15000 });
  await page.waitForFunction(() => window.__renderReady === true, { timeout: 15000 });
  process.stdout.write(JSON.stringify({ browserVersion: browser.version() }) + "\n");
  for await (const line of createInterface({ input: process.stdin })) {
    try {
      const { id, parameters } = JSON.parse(line);
      if (!Number.isSafeInteger(id) || id < 1) throw new Error("Invalid candidate ID.");
      const bytes = await page.evaluate(
        async (candidate) => window.renderLaserCandidate(candidate),
        parameters,
      );
      await writeFile(resolve(outputDirectory, `candidate-${id}.wav`), Uint8Array.from(bytes), { flag: "wx" });
      process.stdout.write(JSON.stringify({ ok: true }) + "\n");
    } catch (error) {
      process.stdout.write(JSON.stringify({ ok: false, error: error.message }) + "\n");
    }
  }
} finally {
  await browser.close();
}