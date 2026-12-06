// Deterministic offline WAV rendering rig: vite dev server + an isolated Chrome
// driven over CDP. This file owns process lifecycle only; page-side rendering
// lives in render.mjs.
//
//   import { startHarness } from "./harness.mjs";
//   const harness = await startHarness();
//   try { await harness.page.navigate(harness.pageUrl); } finally { await harness.close(); }
//
// Sandbox note: child processes are spawned with stdio: "ignore" plus explicit
// file descriptors for logs, never with stdio: "pipe". Node's pipe-based spawn is
// rejected under the Windows sandbox (EPERM); an inherited file descriptor is not.

import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { appendFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, sleep } from "./browser.mjs";

export const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
/** repo/work/m2-r-07-09/tools -> repo */
export const REPO_ROOT = resolve(TOOLS_DIR, "..", "..", "..");
export const DEFAULT_VITE_PORT = 5193;
export const DEFAULT_CHROME_PORT = 9356;
export const DEFAULT_CHROME_EXE = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
export const DEFAULT_PAGE_PATH = "/";

const harnessVersion = "anae-m2r-07-09-harness/v1";

function timestamp() {
  return new Date().toISOString();
}

function labelTimestamp() {
  return timestamp().replace(/[:.]/g, "-");
}

async function fetchWithTimeout(url, timeoutMs = 800) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal, redirect: "manual" });
  } finally {
    clearTimeout(timer);
  }
}

async function isHttpReachable(url, timeoutMs = 800) {
  try {
    const response = await fetchWithTimeout(url, timeoutMs);
    return response.status < 500;
  } catch {
    return false;
  }
}

function isAlive(pid) {
  if (pid === undefined || pid === null) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function waitExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((done) => {
    let timer;
    const onExit = () => {
      clearTimeout(timer);
      done(true);
    };
    timer = setTimeout(() => {
      child.removeListener("exit", onExit);
      done(false);
    }, timeoutMs);
    child.once("exit", onExit);
  });
}

/** Kill a process tree; taskkill /T is needed because vite may own native helpers. */
function treeKill(pid) {
  if (pid === undefined || pid === null) return { ok: true, method: "none" };
  try {
    if (process.platform === "win32") {
      const result = spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
        timeout: 15000,
      });
      // taskkill exits 128 when the process is already gone; treat as success.
      return { ok: result.status === 0 || result.status === 128, method: "taskkill /T /F", status: result.status };
    }
    try {
      process.kill(-pid, "SIGKILL");
      return { ok: true, method: "process.kill(-pid, SIGKILL)" };
    } catch {
      process.kill(pid, "SIGKILL");
      return { ok: true, method: "process.kill(pid, SIGKILL)" };
    }
  } catch (error) {
    return { ok: false, method: process.platform === "win32" ? "taskkill /T /F" : "kill", error: error.message };
  }
}

function tail(file, maximum = 4000) {
  try {
    const text = readFileSync(file, "utf8");
    return text.slice(-maximum);
  } catch {
    return "";
  }
}

function readChromeVersion(endpoint) {
  return fetch(`${endpoint}/json/version`).then(async (response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  });
}

function chromeArguments(options) {
  const { chromePort, profileDir, chromeMode } = options;
  const args = [];
  if (chromeMode === "headless-new") args.push("--headless=new");
  else if (chromeMode === "headless-old") args.push("--headless=old");
  else if (chromeMode === "windowed") {
    // An isolated normal window, positioned off-screen. Used only as a documented
    // fallback when headless audio is unavailable.
    args.push("--window-position=-32000,-32000", "--window-size=900,700");
  } else {
    throw new Error(`unknown chromeMode: ${chromeMode}`);
  }
  args.push(
    `--remote-debugging-port=${chromePort}`,
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--autoplay-policy=no-user-gesture-required",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-extensions",
    "--disable-sync",
    "about:blank",
  );
  return args;
}

async function waitForHttp(url, child, logPath, description, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "not attempted";
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`${description} process exited before becoming ready (exit ${child.exitCode ?? child.signalCode}). Log: ${logPath}\n${tail(logPath)}`);
    }
    try {
      const response = await fetchWithTimeout(url, 1000);
      if (response.status < 500) return response;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error.message;
    }
    await sleep(200);
  }
  throw new Error(`timed out after ${timeoutMs} ms waiting for ${description} at ${url}: ${lastError}. Log: ${logPath}\n${tail(logPath)}`);
}

async function waitForViteEngineModule(baseUrl, child, logPath, timeoutMs) {
  // Fetch the transformed engine module once from Node: this proves the config,
  // the TS transform pipeline and the engine import graph are usable before the
  // browser page asks for them.
  const deadline = Date.now() + timeoutMs;
  let lastError = "not attempted";
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`vite exited while warming /src/engine.ts (exit ${child.exitCode ?? child.signalCode}). Log: ${logPath}\n${tail(logPath)}`);
    }
    try {
      const response = await fetchWithTimeout(`${baseUrl}src/engine.ts`, 30000);
      if (response.ok) return;
      lastError = `HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`;
    } catch (error) {
      lastError = error.message;
    }
    await sleep(400);
  }
  throw new Error(`timed out after ${timeoutMs} ms warming /src/engine.ts: ${lastError}. Log: ${logPath}\n${tail(logPath)}`);
}

/**
 * Start vite dev (127.0.0.1:5193, strictPort) and an isolated Chrome
 * (remote-debugging-port 9356, private user-data-dir), connect over CDP and open
 * the editor page.
 *
 * Options (all optional):
 *   repoRoot       repository root; defaults to the root that contains this
 *                  tools directory (three levels up)
 *   vitePort       default 5193
 *   chromePort     default 9356
 *   chromePath     default %ANAE_CHROME_EXE% or the standard Program Files path
 *   chromeMode     "headless-new" (default) | "headless-old" | "windowed"
 *   chromeArgs     extra Chrome arguments appended after the documented ones
 *   profileDir     default <tools>/.chrome-profile
 *   logDir         default <repo>/work/m2-r-07-09/results/logs
 *   keepProfile    keep the private Chrome profile after close (default false)
 *   viteTimeoutMs  default 180000 (cold TS transform of the editor)
 *   chromeTimeoutMs default 60000
 *
 * Resolves with { page, pageUrl, vite, chrome, logPaths, close(), status() }.
 * Every started process is killed by close(), including the vite process tree; a
 * close report records the pids, exit state, ports and profile cleanup.
 */
export async function startHarness(options = {}) {
  const repoRoot = resolve(options.repoRoot ?? REPO_ROOT);
  const vitePort = options.vitePort ?? DEFAULT_VITE_PORT;
  const chromePort = options.chromePort ?? DEFAULT_CHROME_PORT;
  const chromePath = options.chromePath ?? process.env.ANAE_CHROME_EXE ?? DEFAULT_CHROME_EXE;
  const chromeMode = options.chromeMode ?? "headless-new";
  const keepProfile = options.keepProfile ?? false;
  const profileDir = resolve(options.profileDir ?? join(TOOLS_DIR, ".chrome-profile"));
  const logDir = resolve(options.logDir ?? join(TOOLS_DIR, "..", "results", "logs"));
  const viteTimeoutMs = options.viteTimeoutMs ?? 180000;
  const chromeTimeoutMs = options.chromeTimeoutMs ?? 60000;

  const viteBin = join(repoRoot, "node_modules", "vite", "bin", "vite.js");
  const viteConfig = join(repoRoot, "vite.anae-editor.config.ts");
  if (!existsSync(viteBin)) throw new Error(`vite not found at ${viteBin}; run from the repository root checkout`);
  if (!existsSync(viteConfig)) throw new Error(`vite config not found at ${viteConfig}`);
  if (!existsSync(chromePath)) {
    throw new Error(`Chrome not found at ${chromePath}; set ANAE_CHROME_EXE to the executable path`);
  }

  mkdirSync(profileDir, { recursive: true });
  mkdirSync(logDir, { recursive: true });
  const label = labelTimestamp();
  const logPaths = {
    harness: join(logDir, `${label}-harness.log`),
    vite: join(logDir, `${label}-vite.log`),
    chrome: join(logDir, `${label}-chrome.log`),
  };
  const harnessLog = (event, details = {}) => {
    try {
      appendFileSync(logPaths.harness, `${JSON.stringify({ at: timestamp(), event, ...details })}\n`);
    } catch {
      /* logging must never break the run */
    }
  };
  harnessLog("start", { harnessVersion, repoRoot, vitePort, chromePort, chromeMode, profileDir, node: process.version, platform: process.platform });

  const startedAt = timestamp();
  const startedAtMs = Date.now();
  let viteChild;
  let chromeChild;
  let viteFd;
  let chromeFd;
  let connection;
  let closed = false;
  let closePromise;
  const viteUrl = `http://127.0.0.1:${vitePort}/`;
  const chromeUrl = `http://127.0.0.1:${chromePort}`;
  const pageUrl = `http://127.0.0.1:${vitePort}${options.pagePath ?? DEFAULT_PAGE_PATH}`;

  async function cleanupStartedProcesses() {
    if (connection !== undefined) {
      await connection.send("Browser.close", {}, 5000).catch(() => undefined);
      connection.close();
      connection = undefined;
    }
    if (chromeChild !== undefined) {
      const exited = await waitExit(chromeChild, 8000);
      if (!exited) {
        const result = treeKill(chromeChild.pid);
        harnessLog("chrome.forced-kill", result);
        await waitExit(chromeChild, 8000);
      }
    }
    if (viteChild !== undefined) {
      const exited = await waitExit(viteChild, 3000);
      if (!exited) {
        const result = treeKill(viteChild.pid);
        harnessLog("vite.forced-kill", result);
        await waitExit(viteChild, 8000);
      }
    }
    for (const fd of [viteFd, chromeFd]) {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {
          /* already closed */
        }
      }
      viteFd = undefined;
      chromeFd = undefined;
    }
  }

  try {
    if (await isHttpReachable(viteUrl)) {
      throw new Error(`port ${vitePort} already serves HTTP; stop the process that owns it before starting the harness`);
    }
    if (await isHttpReachable(`${chromeUrl}/json/version`)) {
      throw new Error(`Chrome debugging port ${chromePort} is already in use; stop that Chrome before starting the harness`);
    }

    // ---- vite -----------------------------------------------------------------
    viteFd = openSync(logPaths.vite, "a");
    const viteArgs = [
      viteBin,
      "--config", "vite.anae-editor.config.ts",
      "--host", "127.0.0.1",
      "--port", String(vitePort),
      "--strictPort",
    ];
    viteChild = spawn(process.execPath, viteArgs, {
      cwd: repoRoot,
      stdio: ["ignore", viteFd, viteFd],
      windowsHide: true,
    });
    harnessLog("vite.spawn", { pid: viteChild.pid, command: [process.execPath, ...viteArgs].join(" "), cwd: repoRoot, log: logPaths.vite });
    viteChild.once("error", (error) => harnessLog("vite.spawn-error", { message: error.message }));
    await waitForHttp(viteUrl, viteChild, logPaths.vite, "vite dev server", viteTimeoutMs);
    harnessLog("vite.http-ready", { url: viteUrl });
    await waitForViteEngineModule(viteUrl, viteChild, logPaths.vite, viteTimeoutMs);
    harnessLog("vite.engine-ready", { module: "/src/engine.ts" });

    // ---- isolated Chrome ------------------------------------------------------
    chromeFd = openSync(logPaths.chrome, "a");
    const chromeArgs = [...chromeArguments({ chromePort, profileDir, chromeMode }), ...(options.chromeArgs ?? [])];
    chromeChild = spawn(chromePath, chromeArgs, {
      stdio: ["ignore", chromeFd, chromeFd],
      windowsHide: chromeMode !== "windowed",
    });
    harnessLog("chrome.spawn", { pid: chromeChild.pid, command: [chromePath, ...chromeArgs].join(" "), log: logPaths.chrome });
    chromeChild.once("error", (error) => harnessLog("chrome.spawn-error", { message: error.message }));
    await waitForHttp(`${chromeUrl}/json/version`, chromeChild, logPaths.chrome, "Chrome DevTools endpoint", chromeTimeoutMs);
    const version = await readChromeVersion(chromeUrl);
    harnessLog("chrome.ready", { browser: version.Browser, protocolVersion: version["Protocol-Version"] ?? null });

    // ---- CDP page -------------------------------------------------------------
    connection = await connect(chromePort, { timeoutMs: chromeTimeoutMs });
    await connection.navigate(pageUrl, options.pageTimeoutMs ?? 120000);
    harnessLog("page.navigate", { url: pageUrl, targetId: connection.targetId });

    async function close() {
      if (closePromise !== undefined) return closePromise;
      closePromise = (async () => {
        if (closed) return closeReport;
        closed = true;
        const closeStartedAt = Date.now();
        harnessLog("close.start", {});
        const chromePid = chromeChild?.pid;
        const vitePid = viteChild?.pid;
        let chromeForced = false;
        let viteForced = false;

        if (connection !== undefined) {
          await connection.send("Browser.close", {}, 5000).catch((error) => harnessLog("chrome.browser-close.failed", { message: error.message }));
          connection.close();
          connection = undefined;
        }
        let chromeExited = chromeChild === undefined ? true : await waitExit(chromeChild, 8000);
        if (!chromeExited) {
          chromeForced = true;
          harnessLog("chrome.forced-kill", treeKill(chromePid));
          chromeExited = await waitExit(chromeChild, 8000);
        }
        let viteExited = viteChild === undefined ? true : await waitExit(viteChild, 3000);
        if (!viteExited) {
          viteForced = true;
          harnessLog("vite.forced-kill", treeKill(vitePid));
          viteExited = await waitExit(viteChild, 8000);
        }
        for (const fd of [viteFd, chromeFd]) {
          if (fd !== undefined) {
            try {
              closeSync(fd);
            } catch {
              /* already closed */
            }
          }
        }
        viteFd = undefined;
        chromeFd = undefined;

        // Let the OS release listening sockets before probing them.
        await sleep(300);
        const portsClosed = {
          [String(vitePort)]: !(await isHttpReachable(viteUrl)),
          [String(chromePort)]: !(await isHttpReachable(`${chromeUrl}/json/version`)),
        };
        const processesGone = (!isAlive(chromePid) || chromeExited) && (!isAlive(vitePid) || viteExited);
        let profileRemoved = false;
        let profileError;
        if (!keepProfile) {
          for (let attempt = 0; attempt < 6 && !profileRemoved; attempt += 1) {
            try {
              rmSync(profileDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 });
              profileRemoved = !existsSync(profileDir);
            } catch (error) {
              profileError = error.message;
              await sleep(400);
            }
          }
          if (!profileRemoved && profileError === undefined) profileError = "profile directory still exists after removal attempts";
        }
        closeReport = {
          harnessVersion,
          startedAt,
          closedAt: timestamp(),
          durationMs: Date.now() - startedAtMs,
          chrome: { pid: chromePid, exited: chromeExited, exitCode: chromeChild?.exitCode ?? null, signal: chromeChild?.signalCode ?? null, forcedKill: chromeForced, aliveAfterClose: isAlive(chromePid) },
          vite: { pid: vitePid, exited: viteExited, exitCode: viteChild?.exitCode ?? null, signal: viteChild?.signalCode ?? null, forcedKill: viteForced, aliveAfterClose: isAlive(vitePid) },
          portsClosed,
          processesGone,
          profileDir,
          profileRemoved: keepProfile ? false : profileRemoved,
          keepProfile,
          ...(profileError === undefined ? {} : { profileError }),
          logPaths,
          closeMs: Date.now() - closeStartedAt,
        };
        harnessLog("close.done", closeReport);
        return closeReport;
      })();
      return closePromise;
    }

    let closeReport;

    const harness = {
      harnessVersion,
      repoRoot,
      pageUrl,
      vite: { pid: viteChild.pid, url: viteUrl, log: logPaths.vite, port: vitePort },
      chrome: { pid: chromeChild.pid, url: chromeUrl, port: chromePort, mode: chromeMode, version: version.Browser, log: logPaths.chrome },
      page: connection,
      logPaths,
      startedAt,
      status() {
        return {
          vite: { pid: viteChild.pid, alive: isAlive(viteChild.pid), exitCode: viteChild.exitCode },
          chrome: { pid: chromeChild.pid, alive: isAlive(chromeChild.pid), exitCode: chromeChild.exitCode },
        };
      },
      close,
      tails: () => ({ vite: tail(logPaths.vite), chrome: tail(logPaths.chrome), harness: tail(logPaths.harness) }),
    };
    harnessLog("ready", { pageUrl, chrome: version.Browser });
    return harness;
  } catch (error) {
    harnessLog("start.failed", { message: error.message });
    await cleanupStartedProcesses();
    const context = [error.message, `vite log: ${logPaths.vite}`, `chrome log: ${logPaths.chrome}`, `harness log: ${logPaths.harness}`];
    for (const [name, path] of [["vite", logPaths.vite], ["chrome", logPaths.chrome]]) {
      const text = tail(path);
      if (text.length > 0) context.push(`${name} log tail:\n${text}`);
    }
    throw new Error(context.join("\n"));
  }
}

export { isAlive, sleep };