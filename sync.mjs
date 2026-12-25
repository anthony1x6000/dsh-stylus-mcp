#!/usr/bin/env node
import { createStylusClient } from "./lib/stylus.mjs";

function usage() {
  return `Usage:
  stylus-sync [options]

Updates the installed ROBLOX 2016 Stylus style from stylustheme.css.

Options:
  --file <path>      CSS source file (default: stylustheme.css)
  --name <name>      Installed style name (default: ROBLOX 2016 Stylus Theme)
  --domain <list>    Comma-separated domains (default: the CSS file's own scope)
  --reload           Reload matching tabs after saving
  --status           Print connection and installed styles as JSON
  --list             List installed styles as JSON
  --cdp <url>        Brave DevTools endpoint (default: http://127.0.0.1:9222)
  -h, --help         Show this help`;
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") options.help = true;
    else if (arg === "--reload") options.reload = true;
    else if (arg === "--status") options.status = true;
    else if (arg === "--list") options.list = true;
    else if (["--file", "--name", "--domain", "--cdp"].includes(arg)) {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${arg} requires a value`);
      if (arg === "--file") options.cssPath = value;
      else if (arg === "--name") options.name = value;
      else if (arg === "--domain") options.domains = value.split(",");
      else if (arg === "--cdp") options.cdpUrl = value;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
if (options.help) {
  console.log(usage());
  process.exit(0);
}

const client = createStylusClient({ cdpUrl: options.cdpUrl });
try {
  const result = options.status
    ? await client.status()
    : options.list
      ? await client.listStyles()
      : await client.syncTheme({
          cssPath: options.cssPath,
          name: options.name,
          domains: options.domains,
          reload: options.reload === true,
        });
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(`stylus-sync: ${error.message}`);
  process.exit(1);
}
