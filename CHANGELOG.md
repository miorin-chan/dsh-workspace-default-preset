# Changelog

## 0.1.9 — 2026-12-30

- Apply workspace defaults to new root sessions only before the first turn and use the current agent names.

## 0.1.8 — 2026-12-29

- Configure workspace defaults for acp agents alongside dsh presets.

## 0.1.7 — 2026-12-28

- Minify the client script and check for missing translations across all eight languages at build time.

## 0.1.6 — 2026-12-26

- Support the DSH 0.4.0 release line (workspace environment directory lookup and remote service keys).
- Compose unrecorded workspace sessions under the workspace default preset.

## 0.1.5 — 2026-12-22

- Expose the native plugin switch to Atlas, shorten the plugin detail page, and align localized copy
  across eight locales.

## 0.1.4 — 2026-12-15

- Support the DSH 0.3.0 release line.

## 0.1.0

- Add a per-Workspace Agent preset default stored in `<workspace>/.dsh/agent-preset.json`.
- Inject the Workspace default through the Client `sessions.create` choke point;
  explicit presets keep precedence and stale ids fall back to the global default.
- Add a **Default** submenu to the Workspace context menu; saving also switches the Workspace's retained blank Session.
- Show the effective choice in the submenu title and use the product's localized preset names
  and preset icon for its rows.
