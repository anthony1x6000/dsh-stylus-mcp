#!/usr/bin/env node
import { createInterface } from "node:readline";

import {
  DEFAULT_THEME_NAME,
  DEFAULT_THEME_PATH,
  createStylusClient,
} from "./lib/stylus.mjs";

const SERVER_INFO = { name: "stylus-mcp", version: "1.0.0" };
const SUPPORTED_PROTOCOLS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
  "2024-10-07",
];

const client = createStylusClient();

const styleSelectorProperties = {
  id: { type: "integer", description: "Stylus numeric style id." },
  name: { type: "string", description: "Exact Stylus style name." },
};

const targetProperties = {
  domains: {
    type: "array",
    items: { type: "string" },
    description: 'Hostnames such as ["www.roblox.com"]; subdomains also match. Empty means unset.',
  },
  urls: {
    type: "array",
    items: { type: "string" },
    description: "Exact URLs to match.",
  },
  urlPrefixes: {
    type: "array",
    items: { type: "string" },
    description: "URL prefixes to match.",
  },
  regexps: {
    type: "array",
    items: { type: "string" },
    description: "Regular expressions matched against the full page URL.",
  },
};

const tools = [
  {
    name: "stylus_status",
    description:
      "Check the Brave DevTools connection to the Stylus extension and list installed style ids and names.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "stylus_list_styles",
    description:
      "List every style installed in the Stylus browser extension with enabled state, URL targets, and code length.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "stylus_get_style",
    description:
      "Read one Stylus style by id or exact name. Returns metadata and URL targets; set includeCode=true to return the full CSS.",
    inputSchema: {
      type: "object",
      properties: {
        ...styleSelectorProperties,
        includeCode: {
          type: "boolean",
          description: "Include full section CSS in the response (can be large).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "stylus_upsert_style",
    description:
      "Create or update a Stylus style from CSS text or a CSS file. Existing styles can be selected by id or exact name. A leading @-moz-document wrapper is unwrapped into Stylus URL targets automatically.",
    inputSchema: {
      type: "object",
      properties: {
        ...styleSelectorProperties,
        ...targetProperties,
        css: { type: "string", description: "CSS text to store in the style." },
        filePath: {
          type: "string",
          description:
            "Path to a CSS file to read. Relative paths resolve against the MCP server working directory.",
        },
        enabled: {
          type: "boolean",
          description: "Set whether the style is enabled. Defaults to true for new styles.",
        },
        reload: {
          type: "boolean",
          description: "Reload open tabs whose URLs match the style after saving.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "stylus_set_enabled",
    description: "Enable or disable one Stylus style by id or exact name.",
    inputSchema: {
      type: "object",
      properties: {
        ...styleSelectorProperties,
        enabled: { type: "boolean" },
      },
      required: ["enabled"],
      additionalProperties: false,
    },
  },
  {
    name: "stylus_remove_style",
    description: "Permanently remove one Stylus style by id or exact name.",
    inputSchema: {
      type: "object",
      properties: { ...styleSelectorProperties },
      additionalProperties: false,
    },
  },
  {
    name: "stylus_sync_theme",
    description:
      "Fast path for this repository: overwrites the installed ROBLOX 2016 Stylus style with the current stylustheme.css. Defaults to style name 'ROBLOX 2016 Stylus Theme' and the scope written in the CSS file.",
    inputSchema: {
      type: "object",
      properties: {
        cssPath: {
          type: "string",
          description: `CSS source file. Defaults to ${DEFAULT_THEME_PATH}.`,
        },
        name: {
          type: "string",
          description: `Installed style name. Defaults to "${DEFAULT_THEME_NAME}".`,
        },
        domains: {
          type: "array",
          items: { type: "string" },
          description: "Replaces the CSS file's @-moz-document scope. Omit to keep that scope.",
        },
        enabled: { type: "boolean", description: "Defaults to true." },
        reload: {
          type: "boolean",
          description: "Reload matching open tabs after saving. Stylus normally updates live.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "stylus_reload_tabs",
    description:
      "Reload open browser tabs matching domain/url/prefix/regexp targets, or every HTTP(S) tab with all=true.",
    inputSchema: {
      type: "object",
      properties: {
        ...targetProperties,
        all: { type: "boolean", description: "Reload all HTTP(S) tabs." },
      },
      additionalProperties: false,
    },
  },
];

function writeMessage(message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

function sendResult(id, result) {
  writeMessage({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message, data) {
  writeMessage({
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code, message, ...(data === undefined ? {} : { data }) },
  });
}

function toolText(value) {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
  };
}

function toolError(error) {
  const message = (error instanceof Error ? error.message : String(error)).replace(/^Error:\s+/i, "");
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}

const UPSERT_KEYS = new Set([
  "id",
  "name",
  "css",
  "filePath",
  "domains",
  "urls",
  "urlPrefixes",
  "regexps",
  "enabled",
  "reload",
]);

function checkUpsertArgs(args) {
  const unknown = Object.keys(args).filter((key) => !UPSERT_KEYS.has(key));
  if (unknown.length === 0) return;
  const first = unknown[0];
  if (first === "code") {
    throw new Error('Unknown argument "code"; did you mean "css"?');
  }
  throw new Error(`Unknown argument "${first}"; allowed arguments: ${[...UPSERT_KEYS].join(", ")}`);
}

async function callTool(name, input) {
  const args = input ?? {};
  const id = args.id == null ? null : Number(args.id);
  if (args.id != null && !Number.isInteger(id)) throw new Error("id must be an integer");

  switch (name) {
    case "stylus_status":
      return client.status();
    case "stylus_list_styles":
      return client.listStyles();
    case "stylus_get_style":
      return client.getStyle({
        id,
        name: args.name,
        includeCode: args.includeCode === true,
      });
    case "stylus_upsert_style":
      checkUpsertArgs(args);
      return client.upsertStyle({
        id,
        name: args.name,
        css: args.css,
        filePath: args.filePath,
        domains: args.domains,
        urls: args.urls,
        urlPrefixes: args.urlPrefixes,
        regexps: args.regexps,
        enabled: args.enabled,
        reload: args.reload === true,
      });
    case "stylus_set_enabled":
      return client.setEnabled({ id, name: args.name, enabled: args.enabled });
    case "stylus_remove_style":
      return client.removeStyle({ id, name: args.name });
    case "stylus_sync_theme":
      return client.syncTheme({
        cssPath: args.cssPath,
        name: args.name,
        domains: args.domains,
        enabled: args.enabled,
        reload: args.reload === true,
      });
    case "stylus_reload_tabs":
      return client.reloadTabs({
        domains: args.domains,
        urls: args.urls,
        urlPrefixes: args.urlPrefixes,
        regexps: args.regexps,
        all: args.all === true,
      });
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleRequest(message) {
  const { id, method, params } = message;
  if (method === "initialize") {
    const requested = params?.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested)
      ? requested
      : "2025-06-18";
    sendResult(id, {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: SERVER_INFO,
      instructions:
        "Use stylus_sync_theme to update the installed ROBLOX 2016 theme from stylustheme.css. Use stylus_list_styles or stylus_get_style to inspect Stylus styles. Brave must be running with remote debugging enabled.",
    });
    return;
  }
  if (method === "ping") {
    sendResult(id, {});
    return;
  }
  if (method === "tools/list") {
    sendResult(id, { tools });
    return;
  }
  if (method === "tools/call") {
    if (!params?.name) {
      sendError(id, -32602, "tools/call requires params.name");
      return;
    }
    try {
      const result = await callTool(params.name, params.arguments);
      sendResult(id, toolText(result));
    } catch (error) {
      sendResult(id, toolError(error));
    }
    return;
  }
  if (method === "resources/list") {
    sendResult(id, { resources: [] });
    return;
  }
  if (method === "prompts/list") {
    sendResult(id, { prompts: [] });
    return;
  }
  if (id === undefined || id === null) return;
  sendError(id, -32601, `Method not found: ${method}`);
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch (error) {
    sendError(null, -32700, "Parse error", error.message);
    return;
  }
  Promise.resolve(handleRequest(message)).catch((error) => {
    if (message?.id != null) {
      sendError(message.id, -32603, error instanceof Error ? error.message : String(error));
    } else {
      process.stderr.write(`[stylus-mcp] ${error?.stack || error}\n`);
    }
  });
});

rl.on("close", () => {
  process.exitCode = 0;
});
