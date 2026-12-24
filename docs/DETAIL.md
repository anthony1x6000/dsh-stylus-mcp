# Stylus MCP bridge

This bundle connects DeepSeek Harness to the Stylus browser extension through a
small stdio MCP server. It exposes tools for the installed styles only; it does
not edit extension files or browser storage directly.

## Requirements

- Stylus installed and enabled in Brave.
- Brave started with remote debugging enabled, for example:

  ```bash
  ./brave-debug.sh
  ```

The default endpoint is `http://127.0.0.1:9222` and the default extension id is
the Chrome Web Store id `clngdbkpkpeebahjckkjfobafhncgmne`.

## Tools

- `stylus_status` checks the DevTools connection and lists style ids.
- `stylus_list_styles` lists installed styles with targets and code lengths.
- `stylus_get_style` reads one style's metadata, optionally with its CSS.
- `stylus_upsert_style` creates or updates a style from CSS text or a file.
- `stylus_set_enabled` toggles one style.
- `stylus_remove_style` deletes one style.
- `stylus_sync_theme` quickly updates the installed ROBLOX 2016 theme from
  `stylustheme.css`.
- `stylus_reload_tabs` reloads matching browser tabs when a reload is needed.

Stylus applies saved edits live to open pages; reload is optional.

## Limits

- Plain Stylus styles only. Usercss/UserCSS styles are rejected rather than
  partially migrated.
- Brave must expose a local DevTools port. An already-running Brave cannot be
  switched to remote debugging without restarting it.
