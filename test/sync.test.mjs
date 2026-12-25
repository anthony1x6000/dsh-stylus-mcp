import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import { DEFAULT_EXTENSION_ID } from "../lib/cdp.mjs";
import { DEFAULT_THEME_NAME, createStylusClient } from "../lib/stylus.mjs";

/** Fake DevTools endpoint whose only page runs an in-memory Stylus API. */
function fakeStylus(t, installed = []) {
  const styles = installed.map((style) => structuredClone(style));
  const context = vm.createContext({
    structuredClone,
    API: {
      styles: {
        getAll: async () => styles,
        get: async (id) => styles.find((style) => style.id === id),
        install: async (style) => {
          styles.push({ ...style, id: styles.length + 1 });
          return styles.at(-1);
        },
        editSave: async (style) => {
          styles[styles.findIndex(({ id }) => id === style.id)] = style;
          return style;
        },
      },
    },
  });

  class FakeWebSocket extends EventTarget {
    constructor() {
      super();
      queueMicrotask(() => this.dispatchEvent(new Event("open")));
    }
    async send(raw) {
      const { id, params } = JSON.parse(raw);
      const value = await vm.runInContext(params.expression, context);
      this.dispatchEvent(
        new MessageEvent("message", { data: JSON.stringify({ id, result: { result: { value } } }) }),
      );
    }
    close() {}
  }

  const target = {
    id: "stylus",
    type: "service_worker",
    url: `chrome-extension://${DEFAULT_EXTENSION_ID}/sw.js`,
    webSocketDebuggerUrl: "ws://fake",
  };
  t.mock.method(globalThis, "fetch", async (url) =>
    Response.json(String(url).endsWith("/json/list") ? [target] : {}),
  );
  const realWebSocket = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket;
  t.after(() => {
    globalThis.WebSocket = realWebSocket;
  });
  return styles;
}

/** Copy out of the vm realm, whose arrays fail strict prototype checks. */
function installedScope(styles) {
  const [{ domains, urlPrefixes }] = JSON.parse(JSON.stringify(styles[0].sections));
  return { domains, urlPrefixes };
}

async function themeFile(t, css) {
  const dir = await mkdtemp(path.join(tmpdir(), "stylus-mcp-"));
  t.after(() => rm(dir, { recursive: true }));
  const file = path.join(dir, "theme.css");
  await writeFile(file, css);
  return file;
}

const WRAPPED = '@-moz-document url-prefix("https://www.roblox.com/") { .a { color: red; } }';

test("syncTheme keeps the scope written in the stylesheet", async (t) => {
  const styles = fakeStylus(t);
  await createStylusClient().syncTheme({ cssPath: await themeFile(t, WRAPPED) });
  assert.deepEqual(installedScope(styles), {
    domains: [],
    urlPrefixes: ["https://www.roblox.com/"],
  });
});

test("syncTheme narrows an installed style that was too broad", async (t) => {
  const styles = fakeStylus(t, [
    {
      id: 1,
      name: DEFAULT_THEME_NAME,
      enabled: true,
      sections: [{ code: "", domains: ["roblox.com"] }],
    },
  ]);
  await createStylusClient().syncTheme({ cssPath: await themeFile(t, WRAPPED) });
  assert.equal(styles.length, 1);
  assert.deepEqual(installedScope(styles), {
    domains: [],
    urlPrefixes: ["https://www.roblox.com/"],
  });
});

test("syncTheme still honours explicit domains", async (t) => {
  const styles = fakeStylus(t);
  await createStylusClient().syncTheme({
    cssPath: await themeFile(t, WRAPPED),
    domains: ["example.com"],
  });
  assert.deepEqual(installedScope(styles), {
    domains: ["example.com"],
    urlPrefixes: [],
  });
});

test("syncTheme refuses a stylesheet with no scope at all", async (t) => {
  fakeStylus(t);
  const cssPath = await themeFile(t, ".a { color: red; }");
  await assert.rejects(createStylusClient().syncTheme({ cssPath }), /No URL targets found/);
});
