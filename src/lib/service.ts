/**
 * Host service behind `remote.workspaceAgentPresets`.
 *
 * The service is a plain object with a manual `typertRemote` binding; the
 * matching `./typert` manifest gives the Gateway strict codecs. It resolves a
 * Workspace id through the durable registry, so no path ever arrives from the
 * browser.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { AgentPresetRegistry } from '@deepseek-ai/dsh-agent-preset-registry'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { WorkspaceAgentPresetValue } from './typert.js'
import { normalizePresetId, readWorkspacePreset, writeWorkspacePreset } from './preset-file.js'

/** The service bound to the `workspaceAgentPresets` namespace. */
export interface WorkspaceAgentPresetService {
  read(workspaceId: string): Promise<WorkspaceAgentPresetValue>
  write(workspaceId: string, agentPreset: string | null): Promise<WorkspaceAgentPresetValue>
  /** Wire binding the Gateway reads to mount the namespace. Internal shape, verified against 0.2.2-rc.5. */
  readonly typertRemote: {
    readonly service: WorkspaceAgentPresetService
    readonly serviceKey: 'workspaceAgentPresets'
    readonly namespace: 'workspaceAgentPresets'
  }
}

/**
 * Build the Workspace-scoped preset service.
 * @param ctx - Host context carrying the Workspace registry and Agent presets.
 * @returns the service bound to the `workspaceAgentPresets` namespace.
 */
export function createWorkspaceAgentPresetService(ctx: Context): WorkspaceAgentPresetService {
  const workspaceOf = (workspaceId: string) => {
    if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
      throw new Error('workspace-agent-preset: workspaceId must be a non-empty string')
    }
    // The wire codec already validated a non-empty id; the Workspace id's brand
    // is compile-time only, so this is the one boundary that re-admits it.
    const workspace = ctx.workspaceRegistry.get(workspaceId as WorkspaceId)
    if (workspace === undefined) {
      throw new Error(`workspace-agent-preset: unknown workspace "${workspaceId}"`)
    }
    return workspace
  }

  const directoryOf = (workspaceId: string): string => {
    const workspace = workspaceOf(workspaceId)
    return ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)
  }

  const service = {
    async read(workspaceId: string): Promise<WorkspaceAgentPresetValue> {
      return { agentPreset: await readWorkspacePreset(directoryOf(workspaceId)) }
    },

    async write(workspaceId: string, agentPreset: string | null): Promise<WorkspaceAgentPresetValue> {
      const directory = directoryOf(workspaceId)
      if (agentPreset === null) {
        await writeWorkspacePreset(directory, null)
        return { agentPreset: null }
      }
      const preset = normalizePresetId(agentPreset)
      if (preset === null) {
        throw new Error('workspace-agent-preset: agentPreset must be a non-empty preset id or null')
      }
      const presets = ctx.get('agentPresets')
      if (presets !== undefined) {
        const known = await presets.list()
        if (!known.some(candidate => candidate.id === preset)) {
          throw new Error(`workspace-agent-preset: unknown agent preset "${preset}"`)
        }
      }
      return { agentPreset: await writeWorkspacePreset(directory, preset) }
    },
  }

  Object.defineProperty(service, 'typertRemote', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: { service, serviceKey: 'workspaceAgentPresets', namespace: 'workspaceAgentPresets' },
  })
  return service as WorkspaceAgentPresetService
}

/**
 * Compose unrecorded root Workspace Sessions under their Workspace default preset.
 *
 * Runs on the serial `agent/created` event so imported or handed-over Sessions
 * activated on the Host before their first native turn run with the Workspace
 * default without appending `agent-preset/selected`. Sessions that already
 * record a preset and subagent Sessions stay untouched; missing or unusable
 * defaults log a warning and fall back silently to the global default.
 * @param ctx - Host plugin context carrying the Workspace registry.
 * @returns the event listener disposer.
 */
export function attachUnrecordedSessionPreset(ctx: Context): () => boolean {
  return ctx.on('agent/created', async ({ agent }) => {
    if (agent.session.header.origin === 'subagent') return undefined
    const presets: AgentPresetRegistry | undefined = ctx.get('agentPresets')
    if (presets === undefined) return undefined
    if (presets.presetForSession(agent.session) !== null) return undefined

    const workspaces = ctx.workspaceRegistry.list()
    let workspace = workspaces.find(item => item.sessionIds.includes(agent.id))
    const { cwd } = agent.session.header
    if (workspace === undefined && typeof cwd === 'string' && cwd.length > 0) {
      const matches = workspaces.filter(
        item => ctx.workspaceRegistry.environments.mainDirectory(item.defaultEnvironmentId) === cwd,
      )
      if (matches.length === 1) workspace = matches[0]
    }
    if (workspace === undefined) return undefined

    const desired = await readWorkspacePreset(
      ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId),
    )
    if (desired === null) return undefined
    if (presets.composedPreset(agent.ctx) === desired) return undefined

    try {
      await presets.recompose(agent.ctx, desired)
    } catch (error) {
      ctx.logger?.warn?.('workspace-agent-preset: failed to apply workspace default "%s": %s', desired, error)
    }
    return undefined
  })
}
