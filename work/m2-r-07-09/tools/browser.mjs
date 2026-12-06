// Minimal Chrome DevTools Protocol (CDP) client for the M2-R evidence harness.
//
// Provenance: adapted from work/prog-m408-quality/browser.mjs in this repository
// (the M4-08 quality round driver). The connect/send/evaluate/navigate shape is
// kept so existing probe scripts stay familiar; this copy adds per-call timeouts,
// page load-event waiting, documented console capture and a clean close that does
// not kill a Chrome the caller did not start.
//
// The module has no dependency outside Node 24 (global fetch + WebSocket).

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const defaultTimeoutMs = 120000;

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, fail) => {
    timer = setTimeout(() => fail(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function fetchJson(url, options = {}, timeoutMs = 5000) {
  const response = await withTimeout(fetch(url, options), timeoutMs, `fetch ${url}`);
  const text = await response.text();
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`expected JSON from ${url}, received: ${text.slice(0, 200)}`);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}: ${text.slice(0, 200)}`);
  return value;
}

/**
 * Connect to a Chrome instance that exposes a DevTools HTTP endpoint on `port`.
 * Returns a page driver bound to one page target:
 *   send(method, params)        raw CDP call, resolves with the CDP result
 *   evaluate(expression)        Runtime.evaluate with awaitPromise + returnByValue
 *   navigate(url)               Page.navigate then wait for the load event
 *   waitFor(predicate, label)   poll an async predicate
 *   on(method, listener)        subscribe to CDP events
 *   consoleLines                 Runtime.consoleAPICalled + exception text
 *   close()                     close the WebSocket only (not the browser)
 */
export async function connect(port = 9356, options = {}) {
  const timeoutMs = options.timeoutMs ?? 30000;
  const deadline = Date.now() + timeoutMs;
  let target;
  while (true) {
    const list = await fetchJson(`http://127.0.0.1:${port}/json/list`).catch(() => []);
    target = Array.isArray(list) ? list.find((item) => item.type === "page" && item.webSocketDebuggerUrl) : undefined;
    if (target !== undefined) break;
    if (Date.now() > deadline) throw new Error(`no page target on Chrome port ${port} within ${timeoutMs} ms`);
    await sleep(150);
  }

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await withTimeout(new Promise((done, fail) => {
    socket.addEventListener("open", done, { once: true });
    socket.addEventListener("error", () => fail(new Error(`WebSocket to ${target.webSocketDebuggerUrl} failed`)), { once: true });
  }), timeoutMs, "Chrome WebSocket open");

  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();
  const consoleLines = [];
  let socketClosed = false;

  socket.addEventListener("message", (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.method !== undefined) {
      if (message.method === "Runtime.consoleAPICalled") {
        const text = message.params.args
          .map((arg) => arg.value ?? arg.description ?? arg.type ?? "")
          .join(" ");
        if (consoleLines.length < 500) consoleLines.push(text);
      } else if (message.method === "Runtime.exceptionThrown") {
        const details = message.params.exceptionDetails;
        const text = `EXCEPTION ${details.text ?? ""} ${details.exception?.description ?? ""}`.trim();
        if (consoleLines.length < 500) consoleLines.push(text);
      }
      const handlers = listeners.get(message.method);
      if (handlers !== undefined) {
        for (const handler of [...handlers]) {
          try {
            handler(message.params);
          } catch {
            /* a listener error must not break the CDP loop */
          }
        }
      }
      return;
    }
    if (message.id === undefined) return;
    const entry = pending.get(message.id);
    if (entry === undefined) return;
    pending.delete(message.id);
    if (message.error !== undefined) entry.reject(new Error(`${entry.method}: ${JSON.stringify(message.error)}`));
    else entry.resolve(message.result);
  });

  socket.addEventListener("close", () => {
    socketClosed = true;
    for (const [id, entry] of pending) {
      pending.delete(id);
      entry.reject(new Error(`Chrome WebSocket closed while waiting for ${entry.method}`));
    }
  });

  function send(method, params = {}, sendTimeoutMs = defaultTimeoutMs) {
    if (socketClosed) return Promise.reject(new Error(`cannot send ${method}: Chrome WebSocket is closed`));
    const id = ++nextId;
    const promise = new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, method });
    });
    socket.send(JSON.stringify({ id, method, params }));
    return withTimeout(promise, sendTimeoutMs, method);
  }

  function on(method, listener) {
    let handlers = listeners.get(method);
    if (handlers === undefined) {
      handlers = new Set();
      listeners.set(method, handlers);
    }
    handlers.add(listener);
    return () => handlers.delete(listener);
  }

  function once(method, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        dispose();
        reject(new Error(`timed out waiting for CDP event ${method}`));
      }, timeoutMs);
      const dispose = on(method, (params) => {
        clearTimeout(timer);
        dispose();
        resolve(params);
      });
    });
  }

  async function evaluate(expression, evaluateTimeoutMs = defaultTimeoutMs) {
    const response = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    }, evaluateTimeoutMs);
    if (response.exceptionDetails !== undefined) {
      const details = response.exceptionDetails;
      throw new Error(`page evaluation failed: ${details.exception?.description ?? details.text ?? JSON.stringify(details)}`);
    }
    return response.result?.value;
  }

  async function waitFor(predicate, description, optionsForWait = {}) {
    const attempts = optionsForWait.attempts ?? 600;
    const interval = optionsForWait.intervalMs ?? 100;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (await predicate()) return;
      await sleep(interval);
    }
    throw new Error(`timeout waiting for ${description}`);
  }

  async function navigate(url, navigateTimeoutMs = defaultTimeoutMs) {
    // Register the load waiter before navigating: Page.loadEventFired fires after
    // Page.navigate resolves, so a waiter attached afterwards can miss it.
    const loaded = once("Page.loadEventFired", navigateTimeoutMs).catch(() => undefined);
    await send("Page.navigate", { url }, navigateTimeoutMs);
    const fired = await loaded;
    if (fired === undefined) {
      // Fall back to polling; this also covers same-document navigations.
      await waitFor(async () => {
        try {
          return (await evaluate("document.readyState")) === "complete";
        } catch {
          return false;
        }
      }, `document readyState complete for ${url}`, { attempts: Math.ceil(navigateTimeoutMs / 150), intervalMs: 150 });
    }
    await waitFor(async () => {
      try {
        return (await evaluate("document.readyState")) === "complete" && (await evaluate("location.href")).startsWith(url);
      } catch {
        return false;
      }
    }, `loaded ${url}`, { attempts: Math.ceil(navigateTimeoutMs / 150), intervalMs: 150 });
  }

  await send("Runtime.enable");
  await send("Page.enable");

  return {
    port,
    targetId: target.id,
    targetUrl: target.url,
    send,
    on,
    once,
    evaluate,
    waitFor,
    navigate,
    consoleLines,
    consoleTail: (lines = 20) => consoleLines.slice(-lines),
    close() {
      if (socketClosed) return;
      try {
        socket.close();
      } catch {
        /* already closed */
      }
    },
  };
}