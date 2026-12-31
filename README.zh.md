# @miorin/dsh-workspace-default-preset

[English](README.md)

在侧栏右键工作区，打开 **默认**，选择工作区的默认预设。
启用 `@miorin/dsh-acp-agents` 且有可用智能体时，菜单分为 **新会话模式**、**DSH 预设** 和 **ACP 智能体** 三组。
每组都可以单独选择 **使用全局默认**。

如果默认预设已保存，但空白会话未能切换，可在提示中选择 **重试同步**。
错过提示后，也可重新打开工作区的 **默认** 菜单，选择 **重试同步**。
重试只更新原空白会话，无需重新保存。
已开始的会话保留原预设。

新会话优先使用显式选择，其次是工作区的 **新会话模式**，最后是 ACP 全局默认模式（**DSH 预设**、
**ACP 智能体** 或 **上次使用的模式**）。
进入或首次切到 ACP 时，依次选用工作区指定的智能体、全局模式为「上次使用」时的上次智能体、ACP 全局默认和首个启用项。
本次手选会在该空白会话内保留，并在首页切换工作区时一并带过去。

- 三项配置保存在 `<工作区>/.dsh/agent-preset.json`。
  手工修改文件后请重开菜单或重载 DSH。
- DSH 优先使用会话显式指定的预设，其次是工作区默认和全局默认。
  交接或导入的会话仅在尚未开始首轮且没有预设记录时采用工作区默认值。
  定时任务与子代理保持各自预设。
- 可直接安装 `@miorin/dsh-workspace-default-preset`。
- 本地安装：在本目录运行 `pnpm install --frozen-lockfile` 后，
  从 **插件 → 添加插件** 选择本目录（或通过 `plugin_manager` 安装）。

## 实拍截图

**默认入口**

<picture> <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/entry-dark.png">
<img width="138" alt="工作区菜单中的「默认」入口" src="docs/assets/screenshots/entry-light.png"> </picture>

**默认预设列表**

<picture> <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/main-dark.png"> <img
width="187" alt="工作区默认预设列表勾选「发布审阅」" src="docs/assets/screenshots/main-light.png"> </picture>

[项目文档](docs/README.md)
