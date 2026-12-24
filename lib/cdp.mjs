export const DEFAULT_CDP_URL = "http://127.0.0.1:9222";
export const DEFAULT_EXTENSION_ID = "clngdbkpkpeebahjckkjfobafhncgmne";

const TARGET_PRIORITY = {
  service_worker: 0,
  background_page: 1,
  page: 2,
  other: 3,
};

export class CdpConnection {
  static open(wsUrl, { timeoutMs = 5000 } = {}) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error(`Timed out opening DevTools WebSocket: ${wsUrl}`));
      }, timeoutMs);
      ws.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve(new CdpConnection(ws));
        },
        { once: true },
      );
      ws.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new Error(`Could not open DevTools WebSocket: ${wsUrl}`));
        },
        { once: true },
      );
    });
  }

  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.closed = false;
    ws.addEventListener("message", (event) => this.#onMessage(event));
    ws.addEventListener("close", () => {
      this.closed = true;
      for (const { reject, timer } of this.pending.values()) {
        clearTimeout(timer);
        reject(new Error("DevTools WebSocket closed"));
      }
      this.pending.clear();
    });
    ws.addEventListener("error", () => {});
  }

  #onMessage(event) {
    let raw = event.data;
    if (typeof raw !== "string") {
      try {
        raw = Buffer.from(raw).toString("utf8");
      } catch {
        return;
      }
    }
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (message.id == null) return;
    const entry = this.pending.get(message.id);
    if (!entry) return;
    this.pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) {
      const detail = message.error.data
        ? `: ${typeof message.error.data === "string" ? message.error.data : JSON.stringify(message.error.data)}`
        : "";
      entry.reject(new Error(`${message.error.message || "CDP request failed"}${detail}`));
    } else {
      entry.resolve(message.result);
    }
  }

  send(method, params = {}, { timeoutMs = 15000 } = {}) {
    if (this.closed) return Promise.reject(new Error("DevTools connection is already closed"));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`DevTools request timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  async evaluate(expression, { awaitPromise = true, timeoutMs = 20000 } = {}) {
    const response = await this.send(
      "Runtime.evaluate",
      { expression, awaitPromise, returnByValue: true, userGesture: true },
      { timeoutMs },
    );
    if (response.exceptionDetails) {
      const details = response.exceptionDetails;
      const message =
        details.exception?.description ||
        details.exception?.value ||
        details.text ||
        "JavaScript evaluation failed";
      throw new Error(String(message));
    }
    return response.result?.value;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.ws.close();
    } catch {}
  }
}

export function normalizeCdpUrl(value = DEFAULT_CDP_URL) {
  return String(value).replace(/\/+$/, "");
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${url}: ${await response.text()}`);
  }
  return response.json();
}

export async function getCdpVersion(cdpUrl = DEFAULT_CDP_URL) {
  return fetchJson(`${normalizeCdpUrl(cdpUrl)}/json/version`);
}

export async function listCdpTargets(cdpUrl = DEFAULT_CDP_URL) {
  return fetchJson(`${normalizeCdpUrl(cdpUrl)}/json/list`);
}

export async function createCdpTarget(url, cdpUrl = DEFAULT_CDP_URL) {
  return fetchJson(
    `${normalizeCdpUrl(cdpUrl)}/json/new?${encodeURIComponent(url)}`,
    { method: "PUT" },
  );
}

export async function closeCdpTarget(targetId, cdpUrl = DEFAULT_CDP_URL) {
  try {
    await fetch(`${normalizeCdpUrl(cdpUrl)}/json/close/${encodeURIComponent(targetId)}`, {
      signal: AbortSignal.timeout(2000),
    });
  } catch {}
}

function pickExtensionTargets(targets, extensionId) {
  const prefix = `chrome-extension://${extensionId}/`;
  return targets
    .filter(
      (target) =>
        target.webSocketDebuggerUrl &&
        typeof target.url === "string" &&
        target.url.startsWith(prefix) &&
        target.type in TARGET_PRIORITY,
    )
    .sort((a, b) => TARGET_PRIORITY[a.type] - TARGET_PRIORITY[b.type]);
}

async function probeStylusApi(cdp) {
  try {
    const result = await cdp.evaluate(
      `typeof globalThis.API === "object" && globalThis.API !== null && typeof globalThis.API.styles?.getAll === "function"`,
      { awaitPromise: false, timeoutMs: 2000 },
    );
    return result === true;
  } catch {
    return false;
  }
}

async function waitForStylusApi(cdp, deadline) {
  let delay = 50;
  for (;;) {
    if (await probeStylusApi(cdp)) return;
    if (Date.now() >= deadline) throw new Error("Stylus API did not become ready");
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(delay * 2, 400);
  }
}

/**
 * Connect to a running Stylus extension context (service worker or an
 * extension page). If none is present, open and later close a temporary
 * manage page.
 */
export async function openStylusConnection({
  cdpUrl = DEFAULT_CDP_URL,
  extensionId = DEFAULT_EXTENSION_ID,
  createPage = true,
} = {}) {
  const base = normalizeCdpUrl(cdpUrl);
  let version;
  try {
    version = await getCdpVersion(base);
  } catch (error) {
    throw new Error(
      `Brave DevTools is not reachable at ${base}. Launch Brave with ` +
        `--remote-debugging-port=${new URL(base).port || 9222} (flatpak run com.brave.Browser ...). ` +
        `Underlying error: ${error.message}`,
    );
  }

  const targets = await listCdpTargets(base).catch(() => []);
  for (const target of pickExtensionTargets(targets, extensionId)) {
    let cdp;
    try {
      cdp = await CdpConnection.open(target.webSocketDebuggerUrl);
      await waitForStylusApi(cdp, Date.now() + 2500);
      return { cdp, target, created: false, cdpUrl: base, extensionId, version };
    } catch {
      cdp?.close();
    }
  }

  if (!createPage) {
    throw new Error("No running Stylus extension context was found");
  }
  const target = await createCdpTarget(
    `chrome-extension://${extensionId}/manage.html`,
    base,
  );
  let cdp;
  try {
    cdp = await CdpConnection.open(target.webSocketDebuggerUrl);
    await waitForStylusApi(cdp, Date.now() + 8000);
  } catch (error) {
    cdp?.close();
    await closeCdpTarget(target.id, base);
    throw new Error(
      `Could not open the Stylus extension page (${extensionId}). Check that Stylus is installed and enabled. ${error.message}`,
    );
  }
  return { cdp, target, created: true, cdpUrl: base, extensionId, version };
}

export async function closeStylusConnection(connection) {
  connection?.cdp?.close();
  if (connection?.created && connection.target?.id) {
    await closeCdpTarget(connection.target.id, connection.cdpUrl);
  }
}
