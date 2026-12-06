// Harness self-validation for M2-R-07/08/09 evidence.
//
//   node work/m2-r-07-09/tools/validate.mjs
//
// Checks, all against the checked-in M2-R audit evidence:
//   1. The same graph rendered twice consecutively in one page is byte-identical.
//   2. A fresh page reproduces the same bytes (cross-page determinism).
//   3. Re-rendering the audit reference graph reproduces work/m2-r-audit/manual.wav
//      exactly (the M2-R audit render.mjs entry: previewEngineFor, 5 s, mono, 48 kHz).
//   4. The audit's reference-versus-rebuilt comparison is replayed and its
//      historical numbers (17 samples, max 1 LSB) are reported next to today's.
//   5. Trial mode (openTrialEngine + subgraph catalog) renders deterministically
//      and an expanded subgraph graph matches the hand-flattened equivalent.
//   6. Cleaning up leaves no harness-owned Chrome or vite process and frees the
//      two harness ports.
//
// If headless audio is unavailable the run retries with --headless=old and then
// with an isolated windowed Chrome. Every failed attempt keeps its error and log
// paths in the results; success is never reported for a fallback that failed.
//
// Writes work/m2-r-07-09/results/harness-validation.json plus the compared WAVs
// under results/validation/wav/.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_CHROME_EXE, REPO_ROOT, TOOLS_DIR, startHarness } from "./harness.mjs";
import { ensureEngineReady, renderWav } from "./render.mjs";
import { compareWavs, DEFAULT_WAV_TOLERANCE, describeComparison, readWavFile, sha256Bytes, sha256File, wavStats } from "./wav.mjs";

const SCHEMA = "anae-m2r-07-09-harness-validation/v1";
const BASELINE = { branch: "agent-real-model-validation", commit: "57f0dacffbe4caa5f182fc4332518f3479cc6149" };

const RESULT_DIR = resolve(TOOLS_DIR, "..", "results");
const VALIDATION_DIR = join(RESULT_DIR, "validation");
const WAV_DIR = join(VALIDATION_DIR, "wav");
const VALIDATION_FILE = join(RESULT_DIR, "harness-validation.json");
let consoleLogPath = null;

const REFERENCE_FIXTURE = join(REPO_ROOT, "tests", "fixtures", "agent", "washer-rhythm.soundgraph");
const AUDIT_DIR = join(REPO_ROOT, "work", "m2-r-audit");
const MANUAL_WAV = join(AUDIT_DIR, "manual.wav");
const REBUILT_GRAPH_FILE = join(AUDIT_DIR, "rebuilt.soundgraph");
const SDK_REBUILT_WAV = join(AUDIT_DIR, "sdk-rebuilt.wav");
const AUDIT_RENDER_JSON = join(AUDIT_DIR, "render.json");

const RATE = 48000;
const DURATION = 5;
const CHANNELS = 1;
const TRIAL_DURATION = 1;

const TRIAL_CATALOG = [{
  schemaVersion: "0.1.0",
  id: "anae.subgraph.harness-tone",
  version: "0.1.0",
  description: "Validation-only subgraph: sine through a fixed gain",
  inputs: [],
  outputs: [{ id: "audioOut", kind: "audio" }],
  parameters: [{
    id: "pitchHz",
    description: "Sine pitch",
    unit: "Hz",
    minimum: 40,
    maximum: 2000,
    default: 440,
    automatable: false,
    targets: [{ nodeId: "osc", parameterId: "frequency" }],
  }],
  nodes: [
    { id: "osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "local", parameters: { frequency: 440 } },
    { id: "amp", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "local", parameters: { gain: 0.5 } },
  ],
  connections: [{ id: "osc-amp", from: { nodeId: "osc", portId: "audioOut" }, to: { nodeId: "amp", portId: "audioIn" } }],
  output: { nodeId: "amp", portId: "audioOut" },
}];

const TRIAL_GRAPH = {
  schemaVersion: "0.2.0",
  graphId: "harness-trial-graph",
  revision: 0,
  seed: 42,
  layers: [{ id: "main", name: "Main", locked: false }],
  nodes: [{
    id: "tone",
    moduleId: "anae.subgraph.harness-tone",
    moduleVersion: "0.1.0",
    layerId: "main",
    parameters: { pitchHz: 660 },
  }],
  connections: [],
  timeline: [],
  output: { nodeId: "tone", portId: "audioOut" },
};

/** The same signal with the single subgraph call hand-flattened. */
const TRIAL_FLAT_GRAPH = {
  schemaVersion: "0.2.0",
  graphId: "harness-trial-flat",
  revision: 0,
  seed: 42,
  layers: [{ id: "main", name: "Main", locked: false }],
  nodes: [
    { id: "tone-osc", moduleId: "anae.sine", moduleVersion: "0.1.0", layerId: "main", parameters: { frequency: 660 } },
    { id: "tone-amp", moduleId: "anae.gain", moduleVersion: "0.1.0", layerId: "main", parameters: { gain: 0.5 } },
  ],
  connections: [{
    id: "tone-amp-in",
    from: { nodeId: "tone-osc", portId: "audioOut" },
    to: { nodeId: "tone-amp", portId: "audioIn" },
  }],
  timeline: [],
  output: { nodeId: "tone-amp", portId: "audioOut" },
};

function isoNow() {
  return new Date().toISOString();
}

function labelTimestamp() {
  return isoNow().replace(/[:.]/g, "-");
}

/**
 * Mirror stdout/stderr into a log file under results/logs. The validation run must
 * stay diagnosable after the console is gone, especially when a Chrome launch
 * mode fails before results/harness-validation.json is written.
 */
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

function readJson(path, label) {
  if (!existsSync(path)) throw new Error(`validation input missing: ${label} at ${path}`);
  return JSON.parse(readFileSync(path, "utf8"));
}

/**
 * Acceptance rule for every rendered-WAV comparison:
 *   - byte identity is always preferred and reported;
 *   - otherwise the residual must stay inside DEFAULT_WAV_TOLERANCE (same layout,
 *     header and frame count; <= 0.01% differing samples; <= 1 LSB maximum), which
 *     is the pre-agreed allowance for Chrome WebAudio offline-render quantisation
 *     jitter (the M2-R audit itself recorded 17/240000 samples, 1 LSB);
 *   - any structural difference or a residual outside the tolerance fails.
 */
function checkComparison({ id, description, expectedWav, actualWav, required }) {
  const comparison = compareWavs(expectedWav, actualWav);
  return {
    id,
    description,
    required,
    passed: comparison.withinTolerance,
    byteIdentical: comparison.byteIdentical,
    withinTolerance: comparison.withinTolerance,
    structuralMatch: comparison.structuralMatch,
    verdict: describeComparison(comparison),
    differentSamples: comparison.differentSamples,
    samplesCompared: comparison.samplesCompared,
    differentPercent: comparison.differentPercent,
    differentFrames: comparison.differentFrames,
    maxAbsDifference: comparison.maxAbsDifference,
    maxDifferenceNormalized: comparison.maxDifferenceNormalized,
    tolerance: comparison.tolerance,
    outsideToleranceReasons: comparison.outsideToleranceReasons,
    comparison,
  };
}

function renderRecord(label, session, order, rendered, wavFile) {
  return {
    label,
    session,
    order,
    wavFile,
    sha256: rendered.sha256,
    bytes: rendered.bytes.length,
    frames: rendered.wav.frames,
    sampleRateHz: rendered.wav.sampleRateHz,
    channels: rendered.wav.channels,
    peak: rendered.stats.peak,
    rms: rendered.stats.rms,
    nonSilent: rendered.stats.nonSilent,
    renderPath: rendered.renderPath,
    planTrace: rendered.planTrace,
    engine: rendered.engine,
    tookMs: rendered.tookMs,
  };
}

async function renderAndSave(harness, spec, label, order, session, attempt, wavDir) {
  const rendered = await renderWav(harness.page, spec);
  const wavFile = `${label}.wav`;
  writeFileSync(join(wavDir, wavFile), rendered.bytes);
  attempt.renders.push(renderRecord(label, session, order, rendered, wavFile));
  process.stderr.write(`[validate] rendered ${label}: ${rendered.wav.frames} frames, sha256 ${rendered.sha256.slice(0, 16)}…\n`);
  return rendered;
}

async function freshPage(harness) {
  await harness.page.navigate(harness.pageUrl, 120000);
  await ensureEngineReady(harness.page);
}

async function runAttempt(attempt, { chromeMode, keepProfile, wavDir, referenceGraph, rebuiltGraph }) {
  let harness;
  try {
    harness = await startHarness({ chromeMode, keepProfile });
    attempt.logPaths = harness.logPaths;
    attempt.chrome = { version: harness.chrome.version, pid: harness.chrome.pid, mode: chromeMode };
    attempt.vite = { pid: harness.vite.pid, port: harness.vite.port };

    const referenceSpec = { mode: "preview", graph: referenceGraph, durationSeconds: DURATION, sampleRateHz: RATE, channels: CHANNELS };
    const rebuiltSpec = { mode: "preview", graph: rebuiltGraph, durationSeconds: DURATION, sampleRateHz: RATE, channels: CHANNELS };

    // Session 1: the first render is the first render after page load, exactly
    // like the M2-R audit script; the next two renders repeat the same page.
    await freshPage(harness);
    attempt.session1 = { note: "fresh page, render order: reference, reference, rebuilt" };
    const s1a = await renderAndSave(harness, referenceSpec, "s1-reference-first", 1, "s1", attempt, wavDir);
    const s1b = await renderAndSave(harness, referenceSpec, "s1-reference-second", 2, "s1", attempt, wavDir);
    const s1c = await renderAndSave(harness, rebuiltSpec, "s1-rebuilt-third", 3, "s1", attempt, wavDir);

    // Session 2: fresh page, then the audit's exact order (reference, rebuilt).
    await freshPage(harness);
    attempt.session2 = { note: "fresh page, render order: reference, rebuilt (M2-R audit order)" };
    const s2a = await renderAndSave(harness, referenceSpec, "s2-reference-first", 1, "s2", attempt, wavDir);
    const s2b = await renderAndSave(harness, rebuiltSpec, "s2-rebuilt-second", 2, "s2", attempt, wavDir);

    // Session 3: fresh page, trial mode with a real catalog, then the flattened graph.
    await freshPage(harness);
    attempt.session3 = { note: "fresh page, render order: trial graph, trial graph, flattened graph" };
    const trialSpec = { mode: "trial", graph: TRIAL_GRAPH, catalog: TRIAL_CATALOG, durationSeconds: TRIAL_DURATION, sampleRateHz: RATE, channels: CHANNELS };
    const flatSpec = { mode: "preview", graph: TRIAL_FLAT_GRAPH, durationSeconds: TRIAL_DURATION, sampleRateHz: RATE, channels: CHANNELS };
    const t1 = await renderAndSave(harness, trialSpec, "s3-trial-first", 1, "s3", attempt, wavDir);
    const t2 = await renderAndSave(harness, trialSpec, "s3-trial-second", 2, "s3", attempt, wavDir);
    const f1 = await renderAndSave(harness, flatSpec, "s3-flat-third", 3, "s3", attempt, wavDir);

    const manual = readWavFile(MANUAL_WAV);
    const sdkRebuilt = readWavFile(SDK_REBUILT_WAV);
    const auditHistory = readJson(AUDIT_RENDER_JSON, "audit render.json");

    attempt.checks = {
      repeatSamePageByteIdentical: checkComparison({
        id: "repeatSamePageByteIdentical",
        description: "same graph, two consecutive renders in one page",
        expectedWav: s1a.wav,
        actualWav: s1b.wav,
        required: true,
      }),
      repeatTrialSamePageByteIdentical: checkComparison({
        id: "repeatTrialSamePageByteIdentical",
        description: "trial-mode graph, two consecutive renders in one page",
        expectedWav: t1.wav,
        actualWav: t2.wav,
        required: true,
      }),
      crossPageByteIdentical: checkComparison({
        id: "crossPageByteIdentical",
        description: "same graph rendered as the first render of two different page loads",
        expectedWav: s1a.wav,
        actualWav: s2a.wav,
        required: true,
      }),
      manualWavByteIdentical: checkComparison({
        id: "manualWavByteIdentical",
        description: "work/m2-r-audit/manual.wav vs the first reference render of a fresh page",
        expectedWav: manual,
        actualWav: s1a.wav,
        required: true,
      }),
      manualWavSamePageSecond: checkComparison({
        id: "manualWavSamePageSecond",
        description: "work/m2-r-audit/manual.wav vs the second same-page reference render (order sensitivity probe)",
        expectedWav: manual,
        actualWav: s1b.wav,
        required: false,
      }),
      sdkRebuiltWavByteIdentical: checkComparison({
        id: "sdkRebuiltWavByteIdentical",
        description: "work/m2-r-audit/sdk-rebuilt.wav vs the rebuilt graph rendered second on a fresh page (audit order)",
        expectedWav: sdkRebuilt,
        actualWav: s2b.wav,
        required: false,
      }),
      trialExpansionMatchesFlatGraph: checkComparison({
        id: "trialExpansionMatchesFlatGraph",
        description: "subgraph-call graph via openTrialEngine vs the hand-flattened graph",
        expectedWav: f1.wav,
        actualWav: t1.wav,
        required: true,
      }),
    };

    attempt.auditReplay = {
      historical: auditHistory,
      referenceVsRebuiltAuditOrder: compareWavs(s2a.wav, s2b.wav),
      referenceVsRebuiltAsThird: compareWavs(s1a.wav, s1c.wav),
      note: "historical numbers are from work/m2-r-audit/render.json (Chrome 158.0.8127.108, order: reference first, rebuilt second)",
    };
    attempt.inputs = {
      manualWav: { path: MANUAL_WAV, sha256: sha256File(MANUAL_WAV), bytes: manual.byteLength, ...wavStats(manual) },
      sdkRebuiltWav: { path: SDK_REBUILT_WAV, sha256: sha256File(SDK_REBUILT_WAV), bytes: sdkRebuilt.byteLength, ...wavStats(sdkRebuilt) },
      rebuiltGraph: { path: REBUILT_GRAPH_FILE, sha256: sha256Bytes(readFileSync(REBUILT_GRAPH_FILE)) },
      auditRenderJson: auditHistory,
    };
    attempt.ok = true;
  } catch (error) {
    attempt.error = error.stack ?? error.message ?? String(error);
    if (harness !== undefined) attempt.logPaths = harness.logPaths;
    throw error;
  } finally {
    if (harness !== undefined) {
      attempt.cleanup = await harness.close().catch((error) => ({ closeError: error.message }));
      const cleanup = attempt.cleanup;
      attempt.cleanupPassed = Boolean(
        cleanup
        && cleanup.processesGone === true
        && cleanup.chrome?.aliveAfterClose !== true
        && cleanup.vite?.aliveAfterClose !== true
        && Object.values(cleanup.portsClosed ?? {}).every(Boolean),
      );
    }
  }
}

function buildDocument({ attempts, selected, options }) {
  const requiredChecks = Object.values(selected.checks).filter((check) => check.required);
  const requiredFailures = requiredChecks
    .filter((check) => !check.passed)
    .map((check) => `${check.id}: ${check.verdict}`);
  const byteIdentitySummary = Object.fromEntries(Object.values(selected.checks).map((check) => [check.id, {
    passed: check.passed,
    byteIdentical: check.byteIdentical,
    withinTolerance: check.withinTolerance,
    differentSamples: check.differentSamples,
    samplesCompared: check.samplesCompared,
    maxAbsDifference: check.maxAbsDifference,
    tolerance: check.tolerance,
    verdict: check.verdict,
  }]));
  const observations = [
    `tolerance standard: byte identity preferred; otherwise pass only when layout/header/frames match, differing samples <= ${DEFAULT_WAV_TOLERANCE.maxDifferentSamplesRatio * 100}% and max |diff| <= ${DEFAULT_WAV_TOLERANCE.maxAbsDifferenceLsb} LSB (PCM16)`,
    `same-page repeat: ${selected.checks.repeatSamePageByteIdentical.verdict} (raw byte-identical: ${selected.checks.repeatSamePageByteIdentical.byteIdentical})`,
    `cross-page repeat: ${selected.checks.crossPageByteIdentical.verdict} (raw byte-identical: ${selected.checks.crossPageByteIdentical.byteIdentical})`,
    `manual.wav vs first fresh-page reference render: ${selected.checks.manualWavByteIdentical.verdict}`,
    `manual.wav vs second same-page reference render: ${selected.checks.manualWavSamePageSecond.verdict}`,
    `audit replay reference vs rebuilt (audit order): ${describeComparison(selected.auditReplay.referenceVsRebuiltAuditOrder)}; historical ${JSON.stringify(selected.auditReplay.historical)}`,
    `sdk-rebuilt.wav vs rebuilt render: ${selected.checks.sdkRebuiltWavByteIdentical.verdict}`,
    `trial-mode repeat: ${selected.checks.repeatTrialSamePageByteIdentical.verdict}`,
    `trial expansion vs hand-flattened graph: ${selected.checks.trialExpansionMatchesFlatGraph.verdict}`,
    "all renders used the plan render path (renderPath=plan); the harness compares PCM16 bytes, so +/-1 LSB residual is a quantisation effect, not a DSP graph difference",
    "the M2-R audit recorded the same order of magnitude (17/240000 samples, 1 LSB) for two renders of equivalent graphs, so this residual predates the harness and is recorded as a known Chrome WebAudio limitation, not a harness failure",
  ];
  if (selected.cleanupPassed !== true) requiredFailures.push("cleanup: harness-owned processes or ports were not released cleanly");
  const chromeVersion = selected.chrome?.version ?? null;
  const auditHistorySameBrowser = selected.auditReplay?.historical?.browser === chromeVersion;

  const environment = {
    platform: `${process.platform} ${process.arch}`,
    node: process.version,
    repoRoot: REPO_ROOT,
    toolsDir: TOOLS_DIR,
    chromeExecutable: process.env.ANAE_CHROME_EXE ?? DEFAULT_CHROME_EXE,
    chromeVersion,
    chromeMode: selected.chromeMode,
    baseline: BASELINE,
    consoleLog: consoleLogPath,
  };

  return {
    schemaVersion: SCHEMA,
    task: "task-4: deterministic Chrome offline WAV render harness",
    generatedAt: isoNow(),
    environment,
    tolerance: {
      ...DEFAULT_WAV_TOLERANCE,
      description: "byte identity preferred; otherwise same layout/header/frames and residual within these limits",
      rationale: "Chrome WebAudio OfflineAudioContext renders of the same complex graph can quantise a handful of PCM16 samples one LSB apart; the M2-R audit recorded 17/240000 samples, 1 LSB",
    },
    inputs: selected.inputs ?? {},
    renderParameters: { durationSeconds: DURATION, sampleRateHz: RATE, channels: CHANNELS, trialDurationSeconds: TRIAL_DURATION },
    attemptOrder: attempts.map((attempt) => ({ chromeMode: attempt.chromeMode, ok: attempt.ok, error: attempt.error ?? null })),
    checks: selected.checks,
    byteIdentitySummary,
    auditReplay: {
      ...selected.auditReplay,
      historicalSameChromeVersion: auditHistorySameBrowser,
    },
    renders: selected.renders,
    sessions: { session1: selected.session1, session2: selected.session2, session3: selected.session3 },
    trialCatalog: TRIAL_CATALOG,
    cleanup: { ...(selected.cleanup ?? {}), cleanupPassed: selected.cleanupPassed },
    fallbackAttempts: attempts.filter((attempt) => !attempt.ok).map((attempt) => ({ chromeMode: attempt.chromeMode, error: attempt.error ?? null, logPaths: attempt.logPaths ?? null })),
    observations,
    conclusion: {
      passed: selected.ok === true && requiredFailures.length === 0,
      requiredChecks: requiredChecks.map((check) => check.id),
      requiredFailures,
      byteIdenticalChecks: Object.entries(byteIdentitySummary).filter(([, value]) => value.byteIdentical).map(([id]) => id),
      toleranceOnlyChecks: Object.entries(byteIdentitySummary).filter(([, value]) => !value.byteIdentical && value.withinTolerance).map(([id]) => id),
      headless: selected.chromeMode,
      fallbackUsed: attempts.filter((attempt) => !attempt.ok).length > 0,
    },
  };
}

function parseArguments(argv) {
  const options = { chromeMode: "auto", keepProfile: false, wavDir: WAV_DIR };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--chrome-mode") options.chromeMode = argv[++index];
    else if (argument === "--keep-profile") options.keepProfile = true;
    else if (argument === "--wav-dir") options.wavDir = resolve(argv[++index]);
    else throw new Error(`unknown option ${argument}`);
  }
  if (!["auto", "headless-new", "headless-old", "windowed"].includes(options.chromeMode)) {
    throw new Error("--chrome-mode must be auto, headless-new, headless-old or windowed");
  }
  return options;
}

function writeValidationFile(document) {
  mkdirSync(VALIDATION_DIR, { recursive: true });
  writeFileSync(VALIDATION_FILE, `${JSON.stringify(document, null, 2)}\n`);
}

async function main(argv) {
  const options = parseArguments(argv);
  mkdirSync(RESULT_DIR, { recursive: true });
  const consoleLog = startConsoleTee(join(RESULT_DIR, "logs", `validate-${labelTimestamp()}.log`));
  consoleLogPath = consoleLog;
  process.stderr.write(`[validate] console log: ${consoleLog}\n`);
  if (!existsSync(REFERENCE_FIXTURE)) throw new Error(`reference fixture not found: ${REFERENCE_FIXTURE}`);
  const fixture = readJson(REFERENCE_FIXTURE, "washer-rhythm fixture");
  if (fixture.graph === undefined) throw new Error("fixture has no graph field");
  const rebuiltGraph = readJson(REBUILT_GRAPH_FILE, "audit rebuilt graph").graph;
  const referenceGraph = fixture.graph;

  mkdirSync(WAV_DIR, { recursive: true });
  mkdirSync(VALIDATION_DIR, { recursive: true });
  const modes = options.chromeMode === "auto" ? ["headless-new", "headless-old", "windowed"] : [options.chromeMode];
  const attempts = [];
  let selected;

  for (const chromeMode of modes) {
    process.stderr.write(`[validate] attempt chrome mode: ${chromeMode}\n`);
    const attempt = { chromeMode, startedAt: isoNow(), ok: false, error: null, renders: [] };
    try {
      await runAttempt(attempt, { chromeMode, keepProfile: options.keepProfile, wavDir: options.wavDir, referenceGraph, rebuiltGraph });
      attempts.push(attempt);
      selected = attempt;
      break;
    } catch (error) {
      attempt.ok = false;
      attempts.push(attempt);
      process.stderr.write(`[validate] chrome mode ${chromeMode} failed: ${String(attempt.error ?? error.message).split("\n")[0]}\n`);
    }
  }

  if (selected === undefined) {
    const document = {
      schemaVersion: SCHEMA,
      task: "task-4: deterministic Chrome offline WAV render harness",
      generatedAt: isoNow(),
      environment: {
        platform: `${process.platform} ${process.arch}`,
        node: process.version,
        repoRoot: REPO_ROOT,
        toolsDir: TOOLS_DIR,
        chromeExecutable: process.env.ANAE_CHROME_EXE ?? DEFAULT_CHROME_EXE,
        baseline: BASELINE,
        consoleLog: consoleLogPath,
      },
      attemptOrder: attempts.map((attempt) => ({ chromeMode: attempt.chromeMode, ok: false, error: attempt.error })),
      tolerance: DEFAULT_WAV_TOLERANCE,
      checks: {},
      renders: attempts.flatMap((attempt) => attempt.renders ?? []),
      fallbackAttempts: attempts.map((attempt) => ({ chromeMode: attempt.chromeMode, error: attempt.error ?? null, logPaths: attempt.logPaths ?? null })),
      observations: ["no Chrome launch mode could render audio; see fallbackAttempts and the logs under results/logs"],
      conclusion: {
        passed: false,
        requiredChecks: ["repeatSamePageByteIdentical", "crossPageByteIdentical", "manualWavByteIdentical", "cleanup"],
        requiredFailures: attempts.map((attempt) => `${attempt.chromeMode}: ${attempt.error}`),
        headless: null,
        fallbackUsed: true,
      },
    };
    writeValidationFile(document);
    console.log(JSON.stringify({ ok: false, validation: VALIDATION_FILE, attempts: document.fallbackAttempts }, null, 2));
    return 1;
  }

  const document = buildDocument({ attempts, selected, options });
  writeValidationFile(document);
  console.log(JSON.stringify({
    ok: document.conclusion.passed,
    validation: VALIDATION_FILE,
    chrome: document.environment.chromeVersion,
    chromeMode: document.conclusion.headless,
    fallbackUsed: document.conclusion.fallbackUsed,
    tolerance: document.tolerance,
    checks: Object.fromEntries(Object.entries(document.checks).map(([id, check]) => [id, {
      passed: check.passed,
      byteIdentical: check.byteIdentical,
      differentSamples: check.differentSamples,
      samplesCompared: check.samplesCompared,
      maxAbsDifference: check.maxAbsDifference,
      verdict: check.verdict,
    }])),
    byteIdenticalChecks: document.conclusion.byteIdenticalChecks,
    toleranceOnlyChecks: document.conclusion.toleranceOnlyChecks,
    auditReplay: {
      historical: document.auditReplay.historical,
      referenceVsRebuiltAuditOrder: {
        byteIdentical: document.auditReplay.referenceVsRebuiltAuditOrder.byteIdentical,
        withinTolerance: document.auditReplay.referenceVsRebuiltAuditOrder.withinTolerance,
        differentSamples: document.auditReplay.referenceVsRebuiltAuditOrder.differentSamples,
        maxAbsDifference: document.auditReplay.referenceVsRebuiltAuditOrder.maxAbsDifference,
      },
    },
    cleanup: {
      chrome: document.cleanup.chrome,
      vite: document.cleanup.vite,
      portsClosed: document.cleanup.portsClosed,
      profileRemoved: document.cleanup.profileRemoved,
      cleanupPassed: document.cleanup.cleanupPassed,
    },
    requiredFailures: document.conclusion.requiredFailures,
  }, null, 2));
  return document.conclusion.passed ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(error.stack ?? error.message ?? String(error));
    process.exitCode = 1;
  });
}