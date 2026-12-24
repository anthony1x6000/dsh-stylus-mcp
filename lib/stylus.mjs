import { readFile } from "node:fs/promises";
import path from "node:path";

import { hasTargets, normalizeTargets, parseThemeCss } from "./css.mjs";
import {
  DEFAULT_CDP_URL,
  DEFAULT_EXTENSION_ID,
  closeStylusConnection,
  openStylusConnection,
} from "./cdp.mjs";

export const DEFAULT_THEME_PATH =
  process.env.STYLUS_MCP_THEME_PATH ||
  path.resolve(process.env.STYLUS_MCP_WORKDIR || process.cwd(), "stylustheme.css");
export const DEFAULT_THEME_NAME = "ROBLOX 2016 Stylus Theme";
export const DEFAULT_THEME_DOMAINS = ["roblox.com"];

function jsValue(value) {
  return JSON.stringify(value)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

async function withStylus(options, operation) {
  const connection = await openStylusConnection(options);
  try {
    return await operation(connection);
  } finally {
    await closeStylusConnection(connection);
  }
}

async function evaluateBody(connection, args, body) {
  const expression = `(async () => {
    const args = ${jsValue(args)};
    ${body}
  })()`;
  return connection.cdp.evaluate(expression);
}

const SUMMARIZE = `
  const summarize = (style) => ({
    id: style.id,
    name: style.name,
    enabled: Boolean(style.enabled),
    updateDate: style.updateDate ?? style.installDate ?? null,
    sections: (style.sections || []).map((section) => ({
      codeLength: (section.code || "").length,
      domains: section.domains || [],
      urls: section.urls || [],
      urlPrefixes: section.urlPrefixes || [],
      regexps: section.regexps || [],
    })),
  });
`;

function cleanSections(sections) {
  return sections.map((section) => ({
    code: section.code,
    ...normalizeTargets(section),
  }));
}

function resolveSections({ parsed, explicitTargets, explicitTargetProvided, existing }) {
  if (explicitTargetProvided) {
    return parsed.sections.map((section) => ({
      code: section.code,
      ...explicitTargets,
    }));
  }
  if (parsed.wrapped) {
    return cleanSections(parsed.sections);
  }
  if (existing?.sections?.length) {
    const inherited = existing.sections[0];
    return parsed.sections.map((section) => ({
      code: section.code,
      ...normalizeTargets(inherited),
    }));
  }
  return cleanSections(parsed.sections);
}

export function createStylusClient({
  cdpUrl = process.env.STYLUS_MCP_CDP_URL || DEFAULT_CDP_URL,
  extensionId =
    process.env.STYLUS_MCP_EXTENSION_ID ||
    process.env.STYLUS_EXTENSION_ID ||
    DEFAULT_EXTENSION_ID,
} = {}) {
  const options = { cdpUrl, extensionId };

  async function listStyles() {
    return withStylus(options, (connection) =>
      evaluateBody(
        connection,
        {},
        `
        if (!globalThis.API?.styles) throw new Error("Stylus API is unavailable");
        ${SUMMARIZE}
        const all = await API.styles.getAll();
        return all.map(summarize);
        `,
      ),
    );
  }

  async function getStyle({ id, name, includeCode = false }) {
    if (id == null && !name) throw new Error("Provide a style id or name");
    const style = await withStylus(options, (connection) =>
      evaluateBody(
        connection,
        { id: id ?? null, name: name ?? null },
        `
        if (!globalThis.API?.styles) throw new Error("Stylus API is unavailable");
        let found = null;
        if (args.id != null) {
          found = await API.styles.get(args.id);
        } else {
          const all = await API.styles.getAll();
          const match = all.find((style) => style.name === args.name);
          found = match && await API.styles.get(match.id);
        }
        if (!found) return null;
        return {
          id: found.id,
          name: found.name,
          enabled: Boolean(found.enabled),
          installDate: found.installDate ?? null,
          updateDate: found.updateDate ?? null,
          revision: found._rev ?? null,
          sections: (found.sections || []).map((section) => ({
            code: section.code || "",
            domains: section.domains || [],
            urls: section.urls || [],
            urlPrefixes: section.urlPrefixes || [],
            regexps: section.regexps || [],
          })),
        };
        `,
      ),
    );
    if (!style) throw new Error(id != null ? `No Stylus style with id ${id}` : `No Stylus style named "${name}"`);
    if (!includeCode) {
      style.sections = style.sections.map(({ code, ...rest }) => ({
        ...rest,
        codeLength: code.length,
      }));
    }
    return style;
  }

  async function upsertStyle({
    id,
    name,
    css,
    filePath,
    domains,
    urls,
    urlPrefixes,
    regexps,
    enabled,
    reload = false,
  }) {
    if (css == null && !filePath) throw new Error("Provide CSS text or a filePath");
    const cssText = css ?? (await readFile(path.resolve(filePath), "utf8"));
    const parsed = parseThemeCss(cssText);

    const explicitTargetProvided = [domains, urls, urlPrefixes, regexps].some(
      (value) => value !== undefined,
    );
    const explicitTargets = normalizeTargets({ domains, urls, urlPrefixes, regexps });

    return withStylus(options, async (connection) => {
      let existing = null;
      if (id != null) {
        existing = await evaluateBody(
          connection,
          { id, name: null, includeCode: false },
          `return (await API.styles.get(args.id)) ?? null;`,
        );
        if (!existing) throw new Error(`No Stylus style with id ${id}`);
      } else if (name) {
        existing = await evaluateBody(
          connection,
          { id: null, name, includeCode: false },
          `
          const all = await API.styles.getAll();
          const match = all.find((style) => style.name === args.name);
          return match ? await API.styles.get(match.id) : null;
          `,
        );
      }

      if (!existing && !name) throw new Error("A name is required when creating a style");
      if (existing?.usercssData) {
        throw new Error("This tool updates plain Stylus styles, not UserCSS/Usercss styles");
      }

      const sections = resolveSections({
        parsed,
        explicitTargets,
        explicitTargetProvided,
        existing,
      });
      if (!sections.every(hasTargets)) {
        throw new Error(
          "No URL targets found. Pass domains/urls/urlPrefixes/regexps or use a CSS file with @-moz-document.",
        );
      }

      const payload = {
        id: existing?.id ?? null,
        name: name || existing?.name || null,
        enabled: enabled ?? existing?.enabled ?? true,
        sections,
      };
      const result = await evaluateBody(
        connection,
        payload,
        `
        if (!globalThis.API?.styles) throw new Error("Stylus API is unavailable");
        ${SUMMARIZE}
        let existing = null;
        if (args.id != null) {
          existing = await API.styles.get(args.id);
          if (!existing) throw new Error("No Stylus style with id " + args.id);
        } else if (args.name) {
          const all = await API.styles.getAll();
          const match = all.find((style) => style.name === args.name);
          if (match) existing = await API.styles.get(match.id);
        }
        if (existing) {
          const style = structuredClone(existing);
          style.name = args.name || existing.name;
          style.enabled = Boolean(args.enabled);
          style.sections = args.sections;
          const saved = await API.styles.editSave(style);
          if (Boolean(saved.enabled) !== Boolean(args.enabled)) {
            await API.styles.toggle(saved.id, Boolean(args.enabled));
            saved.enabled = Boolean(args.enabled);
          }
          return { mode: "updated", style: summarize(saved) };
        }
        const saved = await API.styles.install({
          name: args.name,
          enabled: Boolean(args.enabled),
          sections: args.sections,
        });
        return { mode: "created", style: summarize(saved) };
        `,
      );

      if (reload) {
        result.reloaded = await reloadTabsOn(connection, {
          domains: sections.flatMap((section) => section.domains),
          urls: sections.flatMap((section) => section.urls),
          urlPrefixes: sections.flatMap((section) => section.urlPrefixes),
          regexps: sections.flatMap((section) => section.regexps),
        });
      }
      return result;
    });
  }

  async function setEnabled({ id, name, enabled }) {
    if (typeof enabled !== "boolean") throw new Error("enabled must be a boolean");
    if (id == null && !name) throw new Error("Provide a style id or name");
    return withStylus(options, (connection) =>
      evaluateBody(
        connection,
        { id: id ?? null, name: name ?? null, enabled },
        `
        if (!globalThis.API?.styles) throw new Error("Stylus API is unavailable");
        ${SUMMARIZE}
        let found = null;
        if (args.id != null) found = await API.styles.get(args.id);
        else {
          const all = await API.styles.getAll();
          found = all.find((style) => style.name === args.name);
        }
        if (!found) throw new Error("Stylus style not found");
        await API.styles.toggle(found.id, args.enabled);
        return summarize(await API.styles.get(found.id));
        `,
      ),
    );
  }

  async function removeStyle({ id, name }) {
    if (id == null && !name) throw new Error("Provide a style id or name");
    return withStylus(options, (connection) =>
      evaluateBody(
        connection,
        { id: id ?? null, name: name ?? null },
        `
        if (!globalThis.API?.styles) throw new Error("Stylus API is unavailable");
        let found = null;
        if (args.id != null) found = await API.styles.get(args.id);
        else {
          const all = await API.styles.getAll();
          found = all.find((style) => style.name === args.name);
        }
        if (!found) throw new Error("Stylus style not found");
        await API.styles.remove(found.id);
        return { removed: true, id: found.id, name: found.name };
        `,
      ),
    );
  }

  async function reloadTabsOn(connection, targets = {}) {
    const payload = { ...normalizeTargets(targets), all: Boolean(targets.all) };
    return evaluateBody(
      connection,
      payload,
      `
      const tabs = await chrome.tabs.query({});
      const matches = tabs.filter((tab) => {
        if (tab.id == null || !tab.url) return false;
        if (args.all) return /^https?:/i.test(tab.url);
        let host;
        try { host = new URL(tab.url).hostname; } catch { return false; }
        const withoutHash = tab.url.split("#")[0];
        return (
          args.domains.some((domain) => host === domain || host.endsWith("." + domain)) ||
          args.urls.some((url) => url === tab.url || url === withoutHash) ||
          args.urlPrefixes.some((prefix) => prefix && tab.url.startsWith(prefix)) ||
          args.regexps.some((source) => {
            try { return new RegExp("^(" + source + ")$").test(tab.url); } catch { return false; }
          })
        );
      });
      for (const tab of matches) await chrome.tabs.reload(tab.id);
      return matches.map((tab) => ({ id: tab.id, title: tab.title, url: tab.url }));
      `,
    );
  }

  async function reloadTabs(targets = {}) {
    return withStylus(options, (connection) => reloadTabsOn(connection, targets));
  }

  async function syncTheme({
    cssPath = process.env.STYLUS_MCP_CSS_PATH || DEFAULT_THEME_PATH,
    name = DEFAULT_THEME_NAME,
    domains = DEFAULT_THEME_DOMAINS,
    enabled = true,
    reload = false,
  } = {}) {
    const resolved = cssPath === DEFAULT_THEME_PATH ? cssPath : path.resolve(cssPath);
    const css = await readFile(resolved, "utf8");
    const result = await upsertStyle({
      name,
      css,
      domains,
      enabled,
      reload,
    });
    return { ...result, source: resolved };
  }

  async function status() {
    return withStylus(options, async (connection) => {
      const styles = await evaluateBody(
        connection,
        {},
        `
        if (!globalThis.API?.styles) throw new Error("Stylus API is unavailable");
        return (await API.styles.getAll()).map((style) => ({
          id: style.id,
          name: style.name,
          enabled: Boolean(style.enabled),
        }));
        `,
      );
      const manifest = await evaluateBody(
        connection,
        {},
        `return chrome.runtime.getManifest ? chrome.runtime.getManifest() : { name: "Stylus" };`,
      );
      return {
        connected: true,
        cdpUrl: connection.cdpUrl,
        extensionId: connection.extensionId,
        extensionVersion: manifest?.version ?? null,
        browser: connection.version?.Browser ?? null,
        targetType: connection.target?.type ?? null,
        targetUrl: connection.target?.url ?? null,
        styles,
      };
    });
  }

  return {
    status,
    listStyles,
    getStyle,
    upsertStyle,
    setEnabled,
    removeStyle,
    reloadTabs,
    syncTheme,
  };
}
