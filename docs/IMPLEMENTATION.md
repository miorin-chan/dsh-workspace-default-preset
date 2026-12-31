# 工作区默认预设实现说明

产品体验与成功标准见[产品设计](../DESIGN.md)。

## 注入点与同步边界

DSH 的智能体预设全局解析在 `agent-preset-registry` 使用 `selectedDefault ?? default`，
Web Client 新会话流程本身将 `agentPreset` 作为可选参数传给 Host，因此只需在请求离开 Client 前补全。
插件在 `apply` 中包装 Client 的 `sessions.create` 实例方法：

1. 调用方已提供 `agentPreset` 时原样放行（含会话恢复路径）。
2. 未提供时，按 `workspaceId`（或匹配 `cwd` 的工作区）查询工作区默认值。
3. 查不到时原样放行，交由 Host 解析全局默认。
4. 查到后补上 `agentPreset` 再调用原方法。

打开菜单时，Client 从工作区的 `sessionIds` 中定位未归档、未运行且仍持有 Agent scope 的空白会话。
工作区可共用目录，因此同时核对 `workspaceId`、工作区路径和会话 `cwd`。
保存 DSH 默认值成功后，Client 先更新缓存，再核对原会话 ID、scope 和预设，仍匹配才调用 `agentPresets.select`。
同步失败时通过 `contextMenus.notify` 说明保存结果。
若会话仍符合条件且 Host 未锁定预设，提示与同一工作区的 **默认** 菜单共用一次 **重试同步** 操作。
Client 仅在内存中保留待重试的操作，重新打开菜单时检查会话、默认值与名册，目标失效就撤下操作。
重试重新读取工作区配置和预设名册，确认保存值和目标预设仍有效，最后复核会话状态。
重试不调用 `write`，同一工作区的新保存或停用插件会使旧回调失效。

定时任务、子 Agent 与 CLI 路径不经过 Client 的 `sessions.create`。

对于绕过 Client `sessions.create`、直接在 Host 激活且尚未记录预设的根工作区会话，
Host 侧在 `src/lib/service.ts` 导出 `attachUnrecordedSessionPreset(ctx)`，
由 `src/host/index.ts` 的 `apply(ctx)` 在串行事件 `agent/created` 上挂载监听：

1. 跳过子 Agent、缺少 `agentPresets` 服务或 `presets.presetForSession(agent.session) !== null` 的会话。
   即使没有预设记录，只要 `ctx.agents.turnBoundaryOf(agent.session).lastTurn !== 0`，也保留已有组合。
2. 从 `ctx.workspaceRegistry.list()` 先按 `item.sessionIds.includes(agent.id)` 匹配工作区；
   未命中且 `header.cwd` 非空时，
   仅当唯一工作区的 `environments.mainDirectory(defaultEnvironmentId)` 等于 `header.cwd` 才回退匹配。
3. 通过 `readWorkspacePreset` 读取 `<workspace>/.dsh/agent-preset.json`；
   配置缺失或已等于 `presets.composedPreset(agent.ctx)` 时返回。
4. 用 `presets.mount(agent.ctx, desired)` 挂载工作区默认预设。
   冷打开时不追加 `agent-preset/selected`，首轮执行时由宿主记录实际预设。
   挂载失败则记录警告并沿用全局默认，不阻塞 `agents.resume` 等激活流程。

## 可选的新会话模式与 ACP 智能体

打开菜单时，Client 从 `acpActiveSession.getAgentRoster()` 读取启用的智能体、
全局默认智能体和全局默认模式（`defaultMode`）。
服务缺失或列表为空时只显示原生预设。
有智能体时在同一子菜单内用 **新会话模式**、**DSH 预设** 和 **ACP 智能体** 三组标题与分隔线呈现，复用原生菜单操作。

`workspacePresetDefaults` 从同一份工作区缓存提供 `getAcpProfileId(workspaceId)`、
`getDefaults(workspaceId)` 和 `subscribe(listener)`。
保存任一工作区默认值后，Client 会通知订阅方，使 ACP 插件刷新该工作区尚未手动覆写的空白会话。
ACP 在进入或切入时对照启用列表解析有效选项。
保存 `defaultMode` 或 `acpProfileId` 只更新工作区配置和缓存，不调用 `agentPresets.select`。

## 宿主存储与 Remote 协议

- 工作区默认值保存在 `<workspace>/.dsh/agent-preset.json`，
  例如 `{ "defaultMode": "acp", "agentPreset": "standard", "acpProfileId": "codex" }`。
  三个字段均可省略，清除最后一个字段时删除文件。
- Host 注册 `workspaceAgentPresets` 服务，将 `workspaceId` 经 durable Workspace registry 解析成目录并限定只读写该文件；
  同一服务串行更新指定字段，写入使用同目录临时文件加原子重命名。
  浏览器不传递文件系统路径。
- Host 和 Client 复用 `src/lib/typert.ts` 的同一组 Typert 描述符。
  `read(workspaceId)` 与 `write(workspaceId, field, id)` 都返回三个字段，未设置项为 `null`。

## 菜单呈现与失效回退

- 内置 preset 按与 `presetDisplayText` 相同的 id 到词典键映射从 `settings.agentPreset` 读取全名，
  自定义 preset 显示声明名称；通过 `ui-context-menu` 的 keyed slot `contextMenu.icon` 复用内置 preset 图标，
  词典或图标不可用时分别回退 id 或留空。
- 读取时若文件缺失、不可读或 JSON 无效，视作无工作区默认。
  写入时校验非空、长度、控制字符，原生预设另查 DSH 名册。
- 注入后若 Host 返回 `agent-preset/not-found` 或 `agent-preset/invalid`，删除缓存并以无 `agentPreset` 重试一次。
- 停用插件时恢复原 `sessions.create`、撤回 Remote 菜单，并注销 Host 侧 `agent/created` 监听。
