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

保存默认值时，还会查找 `blank` 且 `cwd` 等于该工作区、Client 仍持有 Agent scope 的未开始会话，
调用 `agentPresets.select` 同步组合。
定时任务、子 Agent 与 CLI 路径不经过 Client 的 `sessions.create`。

对于绕过 Client `sessions.create`、
直接在 Host 激活且尚未记录预设的根工作区会话（如导入或交接后尚未进入首个原生回合的会话），
Host 侧在 `src/lib/service.ts` 导出 `attachUnrecordedSessionPreset(ctx)`，
由 `src/host/index.ts` 的 `apply(ctx)` 在串行事件 `agent/created` 上挂载监听：

1. `agent.session.header.origin === 'subagent'`、
   缺少 `agentPresets` 服务或 `presets.presetForSession(agent.session) !== null` 时直接返回，
   不改动子 Agent 与已记录预设的会话。
2. 从 `ctx.workspaceRegistry.list()` 先按 `item.sessionIds.includes(agent.id)` 匹配工作区；
   未命中且 `header.cwd` 非空时，
   仅当唯一工作区的 `environments.mainDirectory(defaultEnvironmentId)` 等于 `header.cwd` 才回退匹配。
3. 通过 `readWorkspacePreset` 读取 `<workspace>/.dsh/agent-preset.json`；
   配置缺失或已等于 `presets.composedPreset(agent.ctx)` 时返回。
4. 调用 `presets.recompose(agent.ctx, desired)` 而不追加 `agent-preset/selected`，保持冷打开会话日志整洁；
   若重组合失败，记录警告并静默回退到全局默认，不阻塞 `agents.resume` 等激活流程。

## 宿主存储与 Remote 协议

- 工作区默认值保存在 `<workspace>/.dsh/agent-preset.json`（如 `{ "agentPreset": "standard" }`）。
- Host 注册 `workspaceAgentPresets` 服务，将 `workspaceId` 经 durable Workspace registry 解析成目录并限定只读写该文件；
  写入使用同目录临时文件加原子重命名，删除文件表示恢复全局默认，浏览器不传递文件系统路径。
- Host 在 `index.js` 显式注册手写 Typert manifest（`src/lib/typert.ts`），
  提供独立于 `typert-loader` 包缓存的严格 codec；Client 通过 `src/client/index.ts` 挂载同名 Remote namespace。

## 菜单呈现与失效回退

- 内置 preset 按与 `presetDisplayText` 相同的 id 到词典键映射从 `settings.agentPreset` 读取全名，
  自定义 preset 显示声明名称；通过 `ui-context-menu` 的 keyed slot `contextMenu.icon` 复用内置 preset 图标，
  词典或图标不可用时分别回退 id 或留空。
- 读取时若文件缺失、不可读或 JSON 无效，视作无工作区默认；写入时校验非空、长度、控制字符及 preset 名册存在性。
- 注入后若 Host 返回 `agent-preset/not-found` 或 `agent-preset/invalid`，删除缓存并以无 `agentPreset` 重试一次。
- 停用插件时恢复原 `sessions.create`、撤回 Remote 菜单，并注销 Host 侧 `agent/created` 监听。
