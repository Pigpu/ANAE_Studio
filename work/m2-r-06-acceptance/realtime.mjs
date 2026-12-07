import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { startHarness } from "../m2-r-07-09/tools/harness.mjs";

const dir = new URL("./results/", import.meta.url);
await mkdir(dir, { recursive: true });
const harness = await startHarness({
  vitePort: 5198, chromePort: 9361,
  profileDir: fileURLToPath(new URL("realtime-profile/", dir)),
  logDir: fileURLToPath(new URL("realtime-logs/", dir)),
});
const { page } = harness;
const project = new URL("../../tests/fixtures/handoff/v4-pilot.soundgraph.json", import.meta.url);
const results = { checks: {}, readings: {} };
const check = (name, value) => { results.checks[name] = Boolean(value); };
try {
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const originalConnect = AudioNode.prototype.connect;
    const originalDisconnect = AudioNode.prototype.disconnect;
    const sources = [];
    AudioNode.prototype.connect = function (target, ...ports) {
      const result = originalConnect.call(this, target, ...ports);
      if (target instanceof AudioDestinationNode && this.context instanceof AudioContext) {
        const analyser = this.context.createAnalyser();
        originalConnect.call(this, analyser);
        sources.push({ output: this, analyser, context: this.context, disconnected: false });
      }
      return result;
    };
    AudioNode.prototype.disconnect = function (...ports) {
      const entry = sources.find(item => item.output === this);
      if (entry && (ports.length === 0 || ports[0] instanceof AudioDestinationNode)) entry.disconnected = true;
      return originalDisconnect.apply(this, ports);
    };
    window.m2rRealtime = () => sources.map(item => {
      const pcm = new Float32Array(item.analyser.fftSize);
      item.analyser.getFloatTimeDomainData(pcm);
      return {
        peak: pcm.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0),
        contextState: item.context.state, disconnected: item.disconnected,
        sampleRate: item.context.sampleRate,
      };
    });
  })()` });
  await page.navigate(harness.pageUrl);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  async function click(selector) {
    const position = await page.evaluate(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    assert.ok(position, selector);
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...position, button: "left", clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...position, button: "left", clickCount: 1 });
  }
  const state = () => page.evaluate("window.m2rRealtime()");
  async function open() {
    await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
    await page.waitFor(() => page.evaluate("Boolean(document.querySelector('.open-button'))"), "open button");
    await click(".open-button");
    const { root } = await page.send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "input.open-input" });
    await page.send("DOM.setFileInputFiles", { nodeId, files: [fileURLToPath(project)] });
    await page.waitFor(() => page.evaluate("document.querySelector('.status')?.textContent.includes('v4-pilot.soundgraph.json')"), "opened pilot");
  }
  const playing = index => page.waitFor(async () => {
    const entry = (await state())[index];
    return entry?.contextState === "running" && entry?.peak > 0.0001;
  }, `real audio output ${index + 1}`, { attempts: 330, intervalMs: 12 });
  const stop = ".actions .play + button";
  await open();
  check("noAudioOnOpen", (await state()).length === 0);
  await click(".play");
  await playing(0);
  results.readings.started = (await state())[0];
  check("realAudioOnClick", results.readings.started.contextState === "running");
  await click(stop);
  await page.waitFor(async () => (await state())[0]?.disconnected, "released first output");
  check("stopDisconnectsOutput", (await state())[0]?.disconnected);
  await click(".play");
  await playing(1);
  results.readings.restarted = (await state())[1];
  check("restartProducesAudio", results.readings.restarted.contextState === "running");
  await page.waitFor(async () => (await state())[1]?.disconnected, "natural playback release");
  check("naturalEndDisconnectsOutput", (await state())[1]?.disconnected);
  await open();
  await page.waitFor(async () => (await state()).slice(0, 2).every(entry => entry.contextState === "closed"), "closed context after opening a file");
  results.readings.closed = await state();
  check("reopenClosesContext", results.readings.closed.length === 2 && results.readings.closed.every(entry => entry.contextState === "closed"));
} catch (error) {
  results.error = error instanceof Error ? error.message : String(error);
  results.console = page.consoleTail(10);
} finally {
  results.allPassed = !results.error && Object.keys(results.checks).length === 6 && Object.values(results.checks).every(Boolean);
  await writeFile(new URL("realtime.json", dir), JSON.stringify(results, null, 2) + "\n");
  console.log(JSON.stringify(results, null, 2));
  await harness.close();
}
if (!results.allPassed) process.exitCode = 1;
