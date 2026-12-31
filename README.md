# @miorin/dsh-workspace-default-preset

[简体中文](README.zh.md)

Right-click a workspace in the sidebar and open **Default** to choose a preset.
When `@miorin/dsh-acp-agents` provides enabled agents, the menu groups **New session mode**,
**DSH presets**, and **ACP agents** separately.
Choose **Use global default** in any group to clear only that override.

If the workspace default is saved but the blank session cannot switch presets,
choose **Retry sync** in the notification or reopen the workspace’s **Default** menu.
Either option updates just that session without saving again.
Sessions that have already started keep their preset.

New sessions follow an explicit selection first, then the workspace **New session mode**,
then the global ACP default mode (**DSH presets**, **ACP agents**, or **Last used**).
When entering or switching to ACP, the picker selects the workspace agent,
the last-used agent (when the global mode is **Last used**), the global ACP default, or the first enabled agent.
A manual choice lasts for that blank session and carries across workspace switches on the New Session page.

- All three settings live in `<workspace>/.dsh/agent-preset.json`.
  Reopen the menu or reload DSH after manual edits.
- DSH uses an explicit session preset first, then the workspace default, then the global default.
  Imported or handed-over sessions inherit the workspace default only before their first turn
  and only if they have no recorded preset.
  Schedules and subagents keep their own presets.
- Install `@miorin/dsh-workspace-default-preset` to use the plugin.
- Local install: run `pnpm install --frozen-lockfile` in this directory and select it in **Plugins → Add plugin**
  (or via `plugin_manager`).

## Screenshots

The screenshots show the Chinese interface.

**Default menu entry**

<picture> <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/entry-dark.png">
<img width="138" alt="Default entry in the Workspace menu" src="docs/assets/screenshots/entry-light.png"> </picture>

**Preset picker**

<picture> <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/main-dark.png"> <img width="187"
alt="Workspace default preset picker with Release Review checked" src="docs/assets/screenshots/main-light.png">
</picture>

[Project documentation](docs/README.md)
