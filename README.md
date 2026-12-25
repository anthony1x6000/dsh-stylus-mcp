# dsh-stylus-mcp

MCP stdio server and DeepSeek Harness bundle for the
[Stylus](https://github.com/openstyles/stylus) browser extension. It lets an
agent list, read, create, update, enable, disable, or remove installed Stylus
styles in a running Brave Flatpak profile, and refresh matching tabs.

The server talks to the live extension through the Chrome DevTools Protocol,
calling Stylus's own `API.styles` methods from an extension context. Stylus then
broadcasts the change to open pages, so an update from `stylustheme.css` appears
live without editing IndexedDB or restarting the browser.

## Requirements

- Node.js 22 or newer (uses the built-in `WebSocket` and `fetch`).
- Brave with the Stylus extension installed and enabled.
- Brave started with a loopback DevTools port.

## Start Brave with remote debugging

Quit any running Brave first; a new command line cannot enable remote debugging
on an already-running browser process. Then run:

```bash
./brave-debug.sh
```

That runs:

```bash
flatpak run com.brave.Browser \
  --remote-debugging-port=9222 \
  --remote-allow-origins='*' \
  --restore-last-session
```

The default endpoint is `http://127.0.0.1:9222`; override it with
`STYLUS_MCP_CDP_URL` or `--cdp`.

## MCP tools

| Tool | What it does |
| --- | --- |
| `stylus_status` | Verifies the Brave/extension connection and lists style ids and names. |
| `stylus_list_styles` | Lists style metadata, targets, enabled state, and code length. |
| `stylus_get_style` | Reads one style by id or exact name; `includeCode` returns full CSS. |
| `stylus_upsert_style` | Creates or updates a style from CSS text or a file, with optional targets and reload. |
| `stylus_set_enabled` | Enables or disables one style. |
| `stylus_remove_style` | Removes one style by id or exact name. |
| `stylus_sync_theme` | Replaces the installed `ROBLOX 2016 Stylus Theme` with the repo's `stylustheme.css`. |
| `stylus_reload_tabs` | Reloads tabs matching domain/url/prefix/regexp targets, or all HTTP(S) tabs. |

`stylus_upsert_style` accepts a plain stylesheet or a userstyle wrapped in
`@-moz-document domain(...) { ... }`. The wrapper is converted into native
Stylus section targets automatically. When updating an existing style by name,
omitted target fields keep the existing targets.

`stylus_sync_theme` uses the scope written in `stylustheme.css`. Pass `domains`
only to replace it: `roblox.com` would also match `create.roblox.com`.

### Example CSS update

```json
{
  "name": "ROBLOX 2016 Stylus Theme",
  "domains": ["www.roblox.com"],
  "css": "body { background: #ff0000 !important; }",
  "enabled": true
}
```

Stylus applies saved changes live to matching open tabs. Set `reload: true`
only if you want the server to reload matching tabs as well.

## CLI

The same client is available as a command for quick updates:

```bash
# update the installed style from the theme repo
./sync.mjs --file ../ROBLOX2016stylus/stylustheme.css

# inspect the connection and installed styles
./sync.mjs --status
./sync.mjs --list

# update a specific file and reload matching tabs
./sync.mjs --file ../ROBLOX2016stylus/stylustheme.css --reload
```

`stylus-sync` (from `package.json` `bin`) exposes the same CLI after linking or
installing the package.

## DeepSeek Harness plugin

This repository is also a configuration-only DSH bundle. `cordis.patch.yml`
inserts one `@deepseek-ai/dsh-mcp-client` row named `stylus`; after activation
the tools appear as `mcp__stylus__stylus_*`.

Install the local checkout into the web profile with the Plugin Manager (or the
`dsh plugin` CLI):

```bash
dsh plugin --profile web add "link:/home/virt/Projects/dsh-plugins/dsh-stylus-mcp"
```

The patch defaults to this workspace layout:

| Environment variable | Default |
| --- | --- |
| `STYLUS_MCP_SERVER` | `~/Projects/dsh-plugins/dsh-stylus-mcp/server.mjs` |
| `STYLUS_MCP_WORKDIR` | `~/Projects/ROBLOX2016stylus` |
| `STYLUS_MCP_THEME_PATH` | `~/Projects/ROBLOX2016stylus/stylustheme.css` |
| `STYLUS_MCP_CDP_URL` | `http://127.0.0.1:9222` |
| `STYLUS_MCP_EXTENSION_ID` | `clngdbkpkpeebahjckkjfobafhncgmne` (Chrome Web Store Stylus) |

The plugin's metadata and detail page live in `locale/*.json`, `docs/DETAIL.md`,
and `icon.svg`.

## How it works

1. The MCP server connects to the Chrome DevTools endpoint on loopback.
2. It finds a running Stylus extension page or MV3 service worker. If none is
   available, it opens a temporary extension manage page and closes it after the
   call.
3. Inside that extension context it calls the extension's own `API.styles`
   methods (`getAll`, `get`, `install`, `editSave`, `toggle`, `remove`).
4. Stylus persists the style and broadcasts the update to matching tabs.

No direct database or LevelDB edits are made while Brave is running.

## Security and limits

- The DevTools port is loopback-only and grants browser control to local
  clients. Keep it bound to `127.0.0.1` and don't expose it on a network.
- Plain Stylus styles only; UserCSS styles are rejected rather than partially
  migrated.
- If Stylus is not installed, or the extension id is different (for example a
  fork), pass the right `STYLUS_MCP_EXTENSION_ID`.
- A browser already running without remote debugging must be restarted before
  the MCP server can attach.
- `stylus_upsert_style` and `stylus_sync_theme` update an existing style by
  exact name when no id is supplied. The default `stylus_sync_theme` name is
  `ROBLOX 2016 Stylus Theme`.

## Test

```bash
node --test test/*.test.mjs
```

The unit tests cover `@-moz-document` parsing, MCP initialization, tool
discovery, and tool error handling without requiring a browser.

## License

MIT
