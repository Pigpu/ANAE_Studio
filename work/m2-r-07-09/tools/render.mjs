// Render named SoundGraphs to WAV files inside an isolated Chrome page.
//
//   node work/m2-r-07-09/tools/render.mjs work/m2-r-07-09/tools/inputs/reference-render.json
//
// Input JSON (one file, graph/catalog paths relative to the input file unless
// absolute; outputDir relative to the repository root unless absolute):
//
//   {
//     "durationSeconds": 5,
//     "sampleRateHz": 48000,
//     "channels": 1,
//     "outputDir": "results/reference-render",
//     "isolate": true,
//     "renders": [
//       { "name": "reference", "mode": "preview", "graphFile": "../../../../tests/fixtures/agent/washer-rhythm.soundgraph" },
//       { "name": "rebuilt", "graphFile": "../../../m2-r-audit/rebuilt.soundgraph" },
//       { "name": "trial-example", "mode": "trial", "graph": { ... }, "catalogFile": "catalog.soundgraph" }
//     ]
//   }
//
// `mode` is "preview" (previewEngineFor, the same entry as the M2-R audit
// scripts), "trial" (openTrialEngine with the supplied subgraph catalog) or
// "formal" (M2-R-13: read a v4 formal project, load its embedded assets and open
// it through the same openTrialEngine entry the editor uses). `graphFile` may
// point at a plain SoundGraph or at a project/fixture file with a top-level
// "graph" field. `catalogFile` may point at an array or at a project file with
// "subgraphDefinitions". A "formal" render takes "project" or "projectFile"
// instead of a graph.
//
// Outputs: <outputDir>/<name>.wav plus a results JSON (default
// <outputDir>/results.json) with name, file, sha256, frames, sampleRateHz,
// channels, peak, RMS and the in-page engine evidence per render.

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, TOOLS_DIR, startHarness } from "./harness.mjs";
import { compareWavs, describeComparison, parseWav, sha256Bytes, wavStats } from "./wav.mjs";

export const RESULTS_SCHEMA = "anae-m2r-07-09-render-results/v1";
const SUPPORTED_SAMPLE_RATES = new Set([44100, 48000]);
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const ENGINE_EXPORTS = ["previewEngineFor", "openTrialEngine", "takeWav", "currentTrialCatalog", "currentEditorRenderPath", "currentPlanTrace", "isTrialEditor", "baseNodeDefinitions"];

/** Mirror CLI stdout/stderr into results/logs so a run stays diagnosable later. */
function startConsoleTee(logFile) {
  mkdirSync(dirname(logFile), { recursive: true });
  writeFileSync(logFile, "");
  const write = (original) => (chunk, encoding, callback) => {
    try {
      appendFileSync(logFile, typeof chunk === "string" ? chunk : Buffer.from(chunk));
    } catch {
      /* the tee must never break the run */
    }
    return original(chunk, encoding, callback);
  };
  process.stdout.write = write(process.stdout.write.bind(process.stdout));
  process.stderr.write = write(process.stderr.write.bind(process.stderr));
  return logFile;
}

function fail(message) {
  throw new Error(`render input error: ${message}`);
}

function requireObject(value, name) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(`${name} must be an object`);
  return value;
}

function requireFiniteNumber(value, name, { minimum, maximum, integer = false } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(`${name} must be a finite number`);
  if (minimum !== undefined && value < minimum) fail(`${name} must be >= ${minimum}`);
  if (maximum !== undefined && value > maximum) fail(`${name} must be <= ${maximum}`);
  if (integer && !Number.isInteger(value)) fail(`${name} must be an integer`);
  return value;
}

function resolveFrom(baseDirectory, path, name) {
  if (typeof path !== "string" || path.length === 0) fail(`${name} must be a non-empty string`);
  return isAbsolute(path) ? resolve(path) : resolve(baseDirectory, path);
}

function readJsonFile(path, name) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    fail(`${name} could not be read at ${path}: ${error.message}`);
  }
  try {
    return { value: JSON.parse(text), text };
  } catch (error) {
    fail(`${name} is not valid JSON at ${path}: ${error.message}`);
  }
}

function isSoundGraph(value) {
  return value !== null && typeof value === "object"
    && typeof value.schemaVersion === "string"
    && Array.isArray(value.nodes)
    && Array.isArray(value.connections);
}

function loadGraphFile(path, name) {
  const { value } = readJsonFile(path, name);
  if (isSoundGraph(value)) return value;
  if (value !== null && typeof value === "object" && isSoundGraph(value.graph)) return value.graph;
  fail(`${name} at ${path} has no SoundGraph (expected a graph object or a top-level "graph" field)`);
}

function loadCatalogFile(path, name) {
  const { value } = readJsonFile(path, name);
  if (Array.isArray(value)) return value;
  if (value !== null && typeof value === "object" && Array.isArray(value.subgraphDefinitions)) return value.subgraphDefinitions;
  fail(`${name} at ${path} has no subgraph catalog (expected an array or a top-level "subgraphDefinitions" array)`);
}

function validateHarnessOptions(value) {
  if (value === undefined) return {};
  requireObject(value, "harness");
  const allowed = ["vitePort", "chromePort", "chromePath", "chromeMode", "profileDir", "logDir", "keepProfile", "viteTimeoutMs", "chromeTimeoutMs", "pagePath", "chromeArgs"];
  const result = {};
  for (const [key, option] of Object.entries(value)) {
    if (!allowed.includes(key)) fail(`harness.${key} is not a supported harness option (${allowed.join(", ")})`);
    if (key === "vitePort" || key === "chromePort") requireFiniteNumber(option, `harness.${key}`, { minimum: 1, maximum: 65535, integer: true });
    if (key === "chromeMode" && !["headless-new", "headless-old", "windowed"].includes(option)) fail('harness.chromeMode must be "headless-new", "headless-old" or "windowed"');
    result[key] = option;
  }
  return result;
}

/**
 * Load and validate one render job description. All file paths in the input are
 * resolved against the directory that contains the input file.
 */
export function loadJob(inputPath) {
  const absoluteInput = resolve(inputPath);
  const baseDirectory = dirname(absoluteInput);
  const { value: input, text } = readJsonFile(absoluteInput, "input");
  requireObject(input, "input");
  if (!Array.isArray(input.renders) || input.renders.length === 0) fail('"renders" must be a non-empty array');

  const durationSeconds = requireFiniteNumber(input.durationSeconds, "durationSeconds", { minimum: 0.001, maximum: 600 });
  const sampleRateHz = requireFiniteNumber(input.sampleRateHz, "sampleRateHz", { minimum: 8000, maximum: 192000, integer: true });
  if (!SUPPORTED_SAMPLE_RATES.has(sampleRateHz)) fail(`sampleRateHz ${sampleRateHz} is not supported by the renderer (44.1 kHz or 48 kHz)`);
  const channels = requireFiniteNumber(input.channels, "channels", { minimum: 1, maximum: 2, integer: true });
  if (input.outputDir !== undefined && (typeof input.outputDir !== "string" || input.outputDir.length === 0)) fail("outputDir must be a non-empty string");
  // File inputs resolve against the input file; the output directory resolves
  // against the repository root so a checked-in input writes into the workspace.
  const outputDir = input.outputDir === undefined
    ? join(REPO_ROOT, "work", "m2-r-07-09", "results", "renders")
    : resolve(REPO_ROOT, input.outputDir);
  const isolate = input.isolate === undefined ? true : Boolean(input.isolate);
  const harness = validateHarnessOptions(input.harness);

  const names = new Set();
  const renders = input.renders.map((raw, index) => {
    const name = `renders[${index}]`;
    requireObject(raw, name);
    if (typeof raw.name !== "string" || !NAME_PATTERN.test(raw.name)) {
      fail(`${name}.name must match ${NAME_PATTERN} (letters, digits, dot, underscore, dash)`);
    }
    if (names.has(raw.name)) fail(`duplicate render name "${raw.name}"`);
    names.add(raw.name);
    const mode = raw.mode ?? "preview";
    if (mode !== "preview" && mode !== "trial" && mode !== "formal") fail(`${name}.mode must be "preview", "trial" or "formal"`);
    let project;
    if (mode === "formal") {
      const hasProject = raw.project !== undefined;
      const hasProjectFile = raw.projectFile !== undefined;
      if (hasProject === hasProjectFile) fail(`${name} uses mode "formal" and needs exactly one of "project" or "projectFile"`);
      project = hasProject ? requireObject(raw.project, `${name}.project`) : readJsonFile(resolveFrom(baseDirectory, raw.projectFile, `${name}.projectFile`), `${name}.projectFile`).value;
      requireObject(project, `${name}.project`);
      if (project.format !== "anae-project" || project.fileVersion !== 4) fail(`${name}.project must be an anae-project fileVersion 4 object`);
    }
    const hasGraph = raw.graph !== undefined;
    const hasGraphFile = raw.graphFile !== undefined;
    if (mode !== "formal" && hasGraph === hasGraphFile) fail(`${name} must have exactly one of "graph" or "graphFile"`);
    if (mode === "formal" && (hasGraph || hasGraphFile)) fail(`${name} uses mode "formal"; remove the graph (it is read from the project)`);
    const graph = hasGraph ? requireObject(raw.graph, `${name}.graph`) : (hasGraphFile ? loadGraphFile(resolveFrom(baseDirectory, raw.graphFile, `${name}.graphFile`), `${name}.graphFile`) : undefined);

    const hasCatalog = raw.catalog !== undefined;
    const hasCatalogFile = raw.catalogFile !== undefined;
    if (hasCatalog && hasCatalogFile) fail(`${name} must not combine "catalog" and "catalogFile"`);
    let catalog;
    if (hasCatalog) {
      if (!Array.isArray(raw.catalog)) fail(`${name}.catalog must be an array of subgraph definitions`);
      catalog = raw.catalog;
    } else if (hasCatalogFile) {
      catalog = loadCatalogFile(resolveFrom(baseDirectory, raw.catalogFile, `${name}.catalogFile`), `${name}.catalogFile`);
    }
    if (mode === "trial" && catalog === undefined) fail(`${name} uses mode "trial" and needs "catalog" or "catalogFile"`);
    if (mode !== "trial" && catalog !== undefined) fail(`${name} uses mode "${mode}"; remove the catalog or switch mode to "trial"`);

    const renderDuration = raw.durationSeconds === undefined ? durationSeconds : requireFiniteNumber(raw.durationSeconds, `${name}.durationSeconds`, { minimum: 0.001, maximum: 600 });
    const renderSampleRate = raw.sampleRateHz === undefined ? sampleRateHz : requireFiniteNumber(raw.sampleRateHz, `${name}.sampleRateHz`, { minimum: 8000, maximum: 192000, integer: true });
    if (!SUPPORTED_SAMPLE_RATES.has(renderSampleRate)) fail(`${name}.sampleRateHz ${renderSampleRate} is not supported (44.1 kHz or 48 kHz)`);
    const renderChannels = raw.channels === undefined ? channels : requireFiniteNumber(raw.channels, `${name}.channels`, { minimum: 1, maximum: 2, integer: true });

    return {
      index,
      name: raw.name,
      mode,
      graph,
      ...(project === undefined ? {} : { project }),
      ...(catalog === undefined ? {} : { catalog }),
      durationSeconds: renderDuration,
      sampleRateHz: renderSampleRate,
      channels: renderChannels,
      expectedFrames: Math.round(renderDuration * renderSampleRate),
    };
  });

  return {
    inputFile: absoluteInput,
    inputSha256: sha256Bytes(Buffer.from(text, "utf8")),
    baseDirectory,
    outputDir,
    resultsFile: join(outputDir, "results.json"),
    isolate,
    harness,
    defaults: { durationSeconds, sampleRateHz, channels },
    renders,
  };
}

// ---------------------------------------------------------------------------
// In-page rendering
// ---------------------------------------------------------------------------

const ENGINE_READY_EXPRESSION = `(async () => {
  try {
    const engineModule = await import("/src/engine.ts");
    const missing = ${JSON.stringify(ENGINE_EXPORTS)}.filter((name) => typeof engineModule[name] !== "function");
    return missing.length === 0
      ? { ok: true }
      : { ok: false, error: "engine module is missing exports: " + missing.join(", ") };
  } catch (error) {
    return { ok: false, error: String((error && (error.stack || error.message)) || error) };
  }
})()`;

/** Poll until /src/engine.ts can be imported by the loaded editor page. */
export async function ensureEngineReady(page, options = {}) {
  const timeoutMs = options.timeoutMs ?? 180000;
  const deadline = Date.now() + timeoutMs;
  let lastError = "not attempted";
  while (Date.now() < deadline) {
    let result;
    try {
      result = await page.evaluate(ENGINE_READY_EXPRESSION);
    } catch (error) {
      lastError = error.message;
      await new Promise((done) => setTimeout(done, 300));
      continue;
    }
    if (result?.ok === true) return;
    lastError = result?.error ?? "unknown error";
    await new Promise((done) => setTimeout(done, 300));
  }
  const consoleTail = page.consoleTail ? page.consoleTail(15) : [];
  throw new Error(`editor page never exposed /src/engine.ts within ${timeoutMs} ms: ${lastError}${consoleTail.length > 0 ? `\npage console:\n${consoleTail.join("\n")}` : ""}`);
}

/** Navigate to the editor URL and wait until the engine module is importable. */
export async function openCleanPage(page, pageUrl, options = {}) {
  await page.navigate(pageUrl, options.navigateTimeoutMs ?? 120000);
  await ensureEngineReady(page, { timeoutMs: options.engineTimeoutMs ?? 180000 });
}

const inPageRenderBody = `(async (spec) => {
  const engineModule = await import("/src/engine.ts");
  const value = (result) => {
    if (result === null || result === undefined) throw new Error("engine returned no result");
    if (result.ok !== true) throw new Error("engine returned not-ok: " + JSON.stringify(result.error ?? result));
    return result.value;
  };
  const startedAt = performance.now();
  const engineInfo = { mode: spec.mode, trialActive: null, trialCatalogSize: null, expectedCatalogSize: null };
  let engine;
  let renderGraph = spec.graph;
  if (spec.mode === "formal") {
    // M2-R-13: open exactly the way the editor opens a v4 project: read the
    // wrapper, load the embedded assets by content, resolve definition sample
    // slots and the top-level bindings, then hand everything to openTrialEngine.
    if (spec.project === null || typeof spec.project !== "object") throw new Error("formal mode needs a v4 project object");
    const formalModule = await import("/src/formal-project.ts");
    const samplesModule = await import("/src/samples.ts");
    const parsed = value(formalModule.parseFormalProject(JSON.stringify(spec.project), engineModule.baseNodeDefinitions()));
    const project = parsed.project;
    const decode = (text) => {
      const binary = atob(text);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return bytes.buffer;
    };
    const embedded = (project.assets ?? []).map((asset) => ({
      assetId: asset.assetId,
      name: asset.name,
      mimeType: asset.mimeType,
      bytes: decode(asset.bytes),
    }));
    let resolved = new Map();
    let remapped = [];
    if (embedded.length > 0) {
      const loaded = await samplesModule.loadProjectAssets(embedded, { verifyAssetId: false });
      if (loaded.ok !== true) throw new Error("v4 project assets failed to load: " + JSON.stringify(loaded.error ?? loaded));
      resolved = new Map(loaded.resolved);
      remapped = loaded.remapped;
    }
    // M2-R-13c: resolve sample usage from this project's own bytes only. The
    // editor helper is pure and mirrors the UI open path, so a formal render is
    // consistent with a cold or warm session and never borrows another project's
    // material from the session cache.
    const usage = formalModule.resolveFormalProjectSampleUsage(project, resolved);
    if (usage.missingBinding !== undefined) {
      throw new Error("v4 project sample bindings are missing: " + usage.missingBinding);
    }
    const definitions = usage.remappedDefinitions;
    const sampleAssets = new Map(usage.trialSampleAssets);
    const bindings = new Map(usage.bindings);
    renderGraph = { ...project.graph, nodes: usage.nodes };
    engine = value(engineModule.openTrialEngine(renderGraph, definitions, bindings, sampleAssets));
    engineInfo.trialActive = engineModule.isTrialEditor();
    engineInfo.trialCatalogSize = engineModule.currentTrialCatalog().length;
    engineInfo.expectedCatalogSize = definitions.length;
    engineInfo.definitions = definitions.map(definition => definition.id + "@" + definition.version + ":" + definition.schemaVersion);
    engineInfo.sampleAssetCount = sampleAssets.size;
    engineInfo.bindingCount = bindings.size;
    engineInfo.remapped = remapped;
    if (engineInfo.trialActive !== true || engineInfo.trialCatalogSize !== engineInfo.expectedCatalogSize) {
      throw new Error("formal open did not activate the expected subgraph catalog");
    }
  } else if (spec.mode === "trial") {
    if (!Array.isArray(spec.catalog)) throw new Error("trial mode needs a catalog array");
    engine = value(engineModule.openTrialEngine(spec.graph, spec.catalog));
    engineInfo.trialActive = engineModule.isTrialEditor();
    engineInfo.trialCatalogSize = engineModule.currentTrialCatalog().length;
    engineInfo.expectedCatalogSize = spec.catalog.length;
    if (engineInfo.trialActive !== true || engineInfo.trialCatalogSize !== engineInfo.expectedCatalogSize) {
      throw new Error("openTrialEngine did not activate the expected subgraph catalog");
    }
  } else {
    engine = value(engineModule.previewEngineFor(spec.graph));
    engineInfo.trialActive = engineModule.isTrialEditor();
    engineInfo.trialCatalogSize = engineModule.currentTrialCatalog().length;
    engineInfo.expectedCatalogSize = 0;
  }
  const rendered = value(await engine.render({
    graph: renderGraph,
    channels: spec.channels,
    sampleRateHz: spec.sampleRateHz,
    durationSeconds: spec.durationSeconds,
  }));
  const blob = engineModule.takeWav(rendered.artifact.id);
  if (blob === null || blob === undefined || typeof blob.arrayBuffer !== "function") {
    throw new Error("takeWav did not return a Blob for artifact " + rendered.artifact.id);
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + 16384));
  }
  return {
    wavBase64: btoa(binary),
    wavBytes: bytes.length,
    engine: engineInfo,
    renderPath: engineModule.currentEditorRenderPath(),
    planTrace: engineModule.currentPlanTrace(),
    tookMs: Math.round(performance.now() - startedAt),
  };
})(__SPEC__)`;

/**
 * Build the page-side render expression for one render spec. Exported so tests
 * and evidence scripts can syntax-check exactly what is sent to Chrome.
 */
export function buildInPageRenderExpression(spec) {
  return inPageRenderBody.replace("__SPEC__", JSON.stringify(spec));
}

/**
 * Render one graph in the loaded page. Returns the WAV bytes plus the engine
 * evidence reported by the page. The caller controls page freshness; validate.mjs
 * uses that to test both same-page repetition and fresh-page determinism.
 */
export async function renderWav(page, render, options = {}) {
  const spec = {
    mode: render.mode,
    graph: render.graph,
    durationSeconds: render.durationSeconds,
    sampleRateHz: render.sampleRateHz,
    channels: render.channels,
    ...(render.catalog === undefined ? {} : { catalog: render.catalog }),
    ...(render.project === undefined ? {} : { project: render.project }),
  };
  const expression = buildInPageRenderExpression(spec);
  const evaluateTimeoutMs = options.evaluateTimeoutMs ?? Math.max(120000, Math.round(render.durationSeconds * 4000));
  const result = await page.evaluate(expression, evaluateTimeoutMs);
  if (result === null || typeof result !== "object" || typeof result.wavBase64 !== "string") {
    throw new Error("page returned no WAV payload");
  }
  const bytes = Buffer.from(result.wavBase64, "base64");
  if (bytes.length !== result.wavBytes) throw new Error(`WAV payload was ${bytes.length} bytes but the page reported ${result.wavBytes}`);
  const wav = parseWav(bytes);
  return {
    bytes,
    wav,
    sha256: sha256Bytes(bytes),
    stats: wavStats(wav),
    engine: result.engine,
    renderPath: result.renderPath,
    planTrace: result.planTrace,
    tookMs: result.tookMs,
    spec,
  };
}

// ---------------------------------------------------------------------------
// Job execution
// ---------------------------------------------------------------------------

function renderResultRecord(render, rendered, wavFileName) {
  const stats = rendered.stats;
  return {
    ok: true,
    name: render.name,
    mode: render.mode,
    wav: wavFileName,
    sha256: rendered.sha256,
    bytes: rendered.bytes.length,
    frames: rendered.wav.frames,
    durationSeconds: rendered.wav.durationSeconds,
    sampleRateHz: rendered.wav.sampleRateHz,
    channels: rendered.wav.channels,
    peak: stats.peak,
    peakDbfs: stats.peakDbfs,
    rms: stats.rms,
    rmsDbfs: stats.rmsDbfs,
    nonSilent: stats.nonSilent,
    renderPath: rendered.renderPath,
    planTrace: rendered.planTrace,
    engine: rendered.engine,
    tookMs: rendered.tookMs,
  };
}

function writeResultsFile(path, document) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(document, null, 2)}\n`, "utf8");
}

/**
 * Execute a normalized job: start the harness, render each entry, write WAVs and
 * a results JSON, then always close the harness. Render failures are recorded per
 * entry; the harness is still closed and the results file is still written.
 */
export async function runJob(job, options = {}) {
  if (job.renders === undefined) throw new TypeError("runJob needs a job returned by loadJob()");
  const outputDir = job.outputDir;
  mkdirSync(outputDir, { recursive: true });
  const startedAt = new Date().toISOString();
  const harnessOptions = { ...job.harness, ...(options.harness ?? {}) };
  const results = [];
  let harness;
  let closeReport;
  let fatalError;

  try {
    harness = await startHarness(harnessOptions);
  } catch (error) {
    const document = {
      schemaVersion: RESULTS_SCHEMA,
      generatedAt: startedAt,
      ok: false,
      error: error.message,
      input: { file: job.inputFile, sha256: job.inputSha256 },
      outputDir,
      renders: [],
    };
    writeResultsFile(job.resultsFile, document);
    throw error;
  }

  try {
    let pageReady = false;
    for (const render of job.renders) {
      if (job.isolate || !pageReady) {
        await openCleanPage(harness.page, harness.pageUrl);
        pageReady = true;
      }
      const wavFileName = `${render.name}.wav`;
      try {
        const rendered = await renderWav(harness.page, render);
        if (rendered.wav.frames !== render.expectedFrames) {
          throw new Error(`render wrote ${rendered.wav.frames} frames, expected ${render.expectedFrames} for ${render.durationSeconds}s at ${render.sampleRateHz}Hz`);
        }
        if (rendered.wav.channels !== render.channels || rendered.wav.sampleRateHz !== render.sampleRateHz) {
          throw new Error(`render wrote ${rendered.wav.channels}ch ${rendered.wav.sampleRateHz}Hz, expected ${render.channels}ch ${render.sampleRateHz}Hz`);
        }
        writeFileSync(join(outputDir, wavFileName), rendered.bytes);
        results.push(renderResultRecord(render, rendered, wavFileName));
        process.stderr.write(`[render] ${render.name}: ${rendered.wav.frames} frames, ${rendered.wav.sampleRateHz} Hz, ${rendered.wav.channels} ch, peak ${rendered.stats.peak.toFixed(6)}, rms ${rendered.stats.rms.toFixed(6)}, ${rendered.tookMs} ms\n`);
      } catch (error) {
        results.push({ ok: false, name: render.name, mode: render.mode, error: error.message });
        process.stderr.write(`[render] ${render.name}: FAILED ${error.message}\n`);
      }
    }
  } catch (error) {
    fatalError = error;
  } finally {
    if (harness !== undefined) {
      closeReport = await harness.close().catch((error) => ({ closeError: error.message }));
    }
  }

  const allRendersOk = results.length === job.renders.length && results.every((entry) => entry.ok);
  const document = {
    schemaVersion: RESULTS_SCHEMA,
    generatedAt: startedAt,
    finishedAt: new Date().toISOString(),
    ok: allRendersOk && fatalError === undefined,
    ...(fatalError === undefined ? {} : { error: fatalError.message }),
    input: { file: job.inputFile, sha256: job.inputSha256 },
    environment: {
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      repoRoot: harness?.repoRoot,
      pageUrl: harness?.pageUrl,
      chrome: harness?.chrome.version,
      chromeMode: harness?.chrome.mode,
    },
    defaults: job.defaults,
    isolate: job.isolate,
    outputDir,
    renders: results,
    cleanup: closeReport,
  };
  writeResultsFile(job.resultsFile, document);
  return document;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArguments(argv) {
  const options = { input: undefined, results: undefined, keepProfile: false, chromeMode: undefined, quiet: false, isolate: undefined };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--results") options.results = argv[++index];
    else if (argument === "--keep-profile") options.keepProfile = true;
    else if (argument === "--chrome-mode") options.chromeMode = argv[++index];
    else if (argument === "--no-isolate") options.isolate = false;
    else if (argument === "--isolate") options.isolate = true;
    else if (argument === "--quiet") options.quiet = true;
    else if (argument.startsWith("--")) throw new Error(`unknown option ${argument}`);
    else if (options.input === undefined) options.input = argument;
    else throw new Error(`unexpected extra argument ${argument}`);
  }
  return options;
}

async function main(argv) {
  const options = parseArguments(argv);
  const consoleLog = startConsoleTee(join(TOOLS_DIR, "..", "results", "logs", `render-${new Date().toISOString().replace(/[:.]/g, "-")}.log`));
  const inputPath = options.input ?? join(TOOLS_DIR, "inputs", "reference-render.json");
  if (!existsSync(inputPath)) {
    console.error(`input JSON not found: ${inputPath}\nusage: node render.mjs <input.json> [--results <path>] [--chrome-mode headless-new|headless-old|windowed] [--keep-profile] [--no-isolate]`);
    return 2;
  }
  const job = loadJob(inputPath);
  if (options.results !== undefined) job.resultsFile = resolve(options.results);
  if (options.isolate !== undefined) job.isolate = options.isolate;
  if (options.keepProfile) job.harness = { ...job.harness, keepProfile: true };
  if (options.chromeMode !== undefined) job.harness = { ...job.harness, chromeMode: options.chromeMode };
  const document = await runJob(job);
  const summary = {
    ok: document.ok,
    results: job.resultsFile,
    outputDir: job.outputDir,
    consoleLog,
    renders: document.renders.map((entry) => (entry.ok
      ? { name: entry.name, sha256: entry.sha256, frames: entry.frames, peak: entry.peak, rms: entry.rms }
      : { name: entry.name, ok: false, error: entry.error })),
    cleanup: document.cleanup,
  };
  console.log(JSON.stringify(summary, null, 2));
  return document.ok ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(error.stack ?? error.message ?? String(error));
    process.exitCode = 1;
  });
}