import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import type { AgentPresetRegistry } from '@deepseek-ai/dsh-agent-preset-registry'
import type { Session, SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type { EnvironmentId, Workspace, WorkspaceId } from '@deepseek-ai/dsh-workspace'

import { apply, inject } from '../index.js'
import { presetDocumentPath, writeWorkspacePreset } from '../lib/preset-file.js'

type WorkspaceFixture = Pick<Workspace, 'id' | 'defaultEnvironmentId' | 'sessionIds'>
type SessionFixture = {
  readonly header: Pick<SessionHeader, 'origin' | 'cwd'>
  readonly events: string[]
  append: (type: string) => void
}
type PresetsFixture = Pick<AgentPresetRegistry, 'presetForSession' | 'composedPreset' | 'recompose'>

// Compile-time anchor ensuring fixture shapes stay aligned with upstream types.
type _AssertSessionHeader = SessionHeader extends SessionFixture['header'] ? true : never
type _AssertSession = Pick<Session, 'header'> extends { readonly header: SessionHeader } ? true : never
type _AssertWorkspace = Workspace extends WorkspaceFixture ? true : never
type _AssertPresets = AgentPresetRegistry extends PresetsFixture ? true : never
void (0 as unknown as [_AssertSessionHeader, _AssertSession, _AssertWorkspace, _AssertPresets])

const roots: string[] = []
const temporaryRoot = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-workspace-default-preset-host-'))
  roots.push(directory)
  return directory
}
after(async () => {
  await Promise.all(roots.map(directory => rm(directory, { recursive: true, force: true })))
})

interface HostHarnessOptions {
  workspaces: readonly WorkspaceFixture[]
  directories: ReadonlyMap<string, string>
  recordedPreset?: string | null
  currentPreset?: string | undefined
  recomposeError?: Error | undefined
  providePresets?: boolean
}

function createHostHarness(options: HostHarnessOptions) {
  const listeners = new Map<string, Array<(payload: unknown) => unknown>>()
  const effects: Array<() => unknown> = []
  const recomposed: Array<{ ctx: unknown, preset: string }> = []
  const warnings: unknown[][] = []
  const provided = new Map<string, unknown>()
  const providePresets = options.providePresets ?? true

  const presets: PresetsFixture = {
    presetForSession() {
      return options.recordedPreset ?? null
    },
    composedPreset() {
      return options.currentPreset
    },
    async recompose(agentCtx, id) {
      if (options.recomposeError !== undefined) throw options.recomposeError
      recomposed.push({ ctx: agentCtx, preset: id })
      return { id }
    },
  }

  const ctx = {
    workspaceRegistry: {
      list: () => options.workspaces,
      get: (id: string) => options.workspaces.find(item => item.id === id),
      environments: {
        mainDirectory(envId: string) {
          const directory = options.directories.get(envId)
          if (directory === undefined) throw new Error(`unknown environment: ${envId}`)
          return directory
        },
      },
    },
    logger: {
      warn(...args: unknown[]) {
        warnings.push(args)
      },
    },
    provide(key: string, value: unknown) {
      provided.set(key, value)
      return () => {
        provided.delete(key)
      }
    },
    effect(install: () => () => unknown) {
      const dispose = install()
      effects.push(dispose)
      return dispose
    },
    inject() {
      // Skip Typert mounting in unit tests; tested separately via service wiring.
    },
    get(key: string) {
      if (key === 'agentPresets') return providePresets ? presets : undefined
      return undefined
    },
    on(event: string, listener: (payload: unknown) => unknown) {
      const bucket = listeners.get(event) ?? []
      bucket.push(listener)
      listeners.set(event, bucket)
      return () => {
        const current = listeners.get(event)
        if (current === undefined) return false
        const index = current.indexOf(listener)
        if (index === -1) return false
        current.splice(index, 1)
        return true
      }
    },
  }

  const emitCreated = async (agent: {
    id: SessionId
    ctx: Record<string, unknown>
    session: SessionFixture
  }) => {
    const current = [...(listeners.get('agent/created') ?? [])]
    for (const listener of current) {
      await listener({ agent, source: 'resume' })
    }
  }

  const createSession = (header: Pick<SessionHeader, 'origin' | 'cwd'> = {}): SessionFixture => {
    const events: string[] = []
    return {
      header,
      events,
      append(type: string) {
        events.push(type)
      },
    }
  }

  return {
    ctx,
    listeners,
    effects,
    recomposed,
    warnings,
    provided,
    emitCreated,
    createSession,
  }
}

test('declares workspaceRegistry injection on the Host half', () => {
  assert.deepEqual(inject, ['workspaceRegistry'])
})

test('composes an unrecorded root session matched by sessionIds without logging agent-preset/selected', async () => {
  const workspaceDir = await temporaryRoot()
  await writeWorkspacePreset(workspaceDir, 'human-tone')

  const harness = createHostHarness({
    workspaces: [{
      id: 'ws-1' as WorkspaceId,
      defaultEnvironmentId: 'env-1' as EnvironmentId,
      sessionIds: ['sess-1' as SessionId],
    }],
    directories: new Map([['env-1', workspaceDir]]),
    recordedPreset: null,
    currentPreset: 'standard',
  })

  apply(harness.ctx as never)
  const agentCtx = { marker: 'agent-1' }
  const session = harness.createSession({})
  await harness.emitCreated({ id: 'sess-1' as SessionId, ctx: agentCtx, session })

  assert.deepEqual(harness.recomposed, [{ ctx: agentCtx, preset: 'human-tone' }])
  assert.deepEqual(session.events, [])
  assert.equal(harness.warnings.length, 0)
})

test('falls back to a unique header.cwd match when sessionIds does not include the session', async () => {
  const workspaceDir = await temporaryRoot()
  await writeWorkspacePreset(workspaceDir, 'human-tone')

  const harness = createHostHarness({
    workspaces: [{
      id: 'ws-1' as WorkspaceId,
      defaultEnvironmentId: 'env-1' as EnvironmentId,
      sessionIds: [],
    }],
    directories: new Map([['env-1', workspaceDir]]),
    recordedPreset: null,
    currentPreset: 'standard',
  })

  apply(harness.ctx as never)
  const agentCtx = { marker: 'agent-cwd' }
  const session = harness.createSession({ cwd: workspaceDir })
  await harness.emitCreated({ id: 'sess-new' as SessionId, ctx: agentCtx, session })

  assert.deepEqual(harness.recomposed, [{ ctx: agentCtx, preset: 'human-tone' }])
  assert.deepEqual(session.events, [])
})

test('skips ambiguous header.cwd matches shared by multiple workspaces', async () => {
  const sharedDir = await temporaryRoot()
  await writeWorkspacePreset(sharedDir, 'human-tone')

  const harness = createHostHarness({
    workspaces: [
      { id: 'ws-1' as WorkspaceId, defaultEnvironmentId: 'env-1' as EnvironmentId, sessionIds: [] },
      { id: 'ws-2' as WorkspaceId, defaultEnvironmentId: 'env-2' as EnvironmentId, sessionIds: [] },
    ],
    directories: new Map([
      ['env-1', sharedDir],
      ['env-2', sharedDir],
    ]),
    recordedPreset: null,
    currentPreset: 'standard',
  })

  apply(harness.ctx as never)
  await harness.emitCreated({ id: 'sess-ambig' as SessionId, ctx: {}, session: harness.createSession({ cwd: sharedDir }) })

  assert.deepEqual(harness.recomposed, [])
})

test('skips sessions that already record a preset, subagent sessions, missing agentPresets, and matching compositions', async () => {
  const workspaceDir = await temporaryRoot()
  await writeWorkspacePreset(workspaceDir, 'human-tone')

  const recorded = createHostHarness({
    workspaces: [{
      id: 'ws-1' as WorkspaceId,
      defaultEnvironmentId: 'env-1' as EnvironmentId,
      sessionIds: ['sess-1' as SessionId],
    }],
    directories: new Map([['env-1', workspaceDir]]),
    recordedPreset: 'standard',
    currentPreset: 'standard',
  })
  apply(recorded.ctx as never)
  await recorded.emitCreated({ id: 'sess-1' as SessionId, ctx: {}, session: recorded.createSession({}) })
  assert.deepEqual(recorded.recomposed, [])

  const subagent = createHostHarness({
    workspaces: [{
      id: 'ws-1' as WorkspaceId,
      defaultEnvironmentId: 'env-1' as EnvironmentId,
      sessionIds: ['sess-sub' as SessionId],
    }],
    directories: new Map([['env-1', workspaceDir]]),
    recordedPreset: null,
    currentPreset: 'standard',
  })
  apply(subagent.ctx as never)
  await subagent.emitCreated({ id: 'sess-sub' as SessionId, ctx: {}, session: subagent.createSession({ origin: 'subagent' }) })
  assert.deepEqual(subagent.recomposed, [])

  const noRegistry = createHostHarness({
    workspaces: [{
      id: 'ws-1' as WorkspaceId,
      defaultEnvironmentId: 'env-1' as EnvironmentId,
      sessionIds: ['sess-1' as SessionId],
    }],
    directories: new Map([['env-1', workspaceDir]]),
    providePresets: false,
  })
  apply(noRegistry.ctx as never)
  await noRegistry.emitCreated({ id: 'sess-1' as SessionId, ctx: {}, session: noRegistry.createSession({}) })
  assert.deepEqual(noRegistry.recomposed, [])

  const alreadyComposed = createHostHarness({
    workspaces: [{
      id: 'ws-1' as WorkspaceId,
      defaultEnvironmentId: 'env-1' as EnvironmentId,
      sessionIds: ['sess-1' as SessionId],
    }],
    directories: new Map([['env-1', workspaceDir]]),
    recordedPreset: null,
    currentPreset: 'human-tone',
  })
  apply(alreadyComposed.ctx as never)
  await alreadyComposed.emitCreated({ id: 'sess-1' as SessionId, ctx: {}, session: alreadyComposed.createSession({}) })
  assert.deepEqual(alreadyComposed.recomposed, [])
})

test('degrades cleanly on missing or invalid preset files and on recompose failures', async () => {
  const missingDir = await temporaryRoot()
  const missing = createHostHarness({
    workspaces: [{
      id: 'ws-1' as WorkspaceId,
      defaultEnvironmentId: 'env-1' as EnvironmentId,
      sessionIds: ['sess-1' as SessionId],
    }],
    directories: new Map([['env-1', missingDir]]),
    recordedPreset: null,
  })
  apply(missing.ctx as never)
  await missing.emitCreated({ id: 'sess-1' as SessionId, ctx: {}, session: missing.createSession({}) })
  assert.deepEqual(missing.recomposed, [])
  assert.equal(missing.warnings.length, 0)

  const invalidDir = await temporaryRoot()
  await mkdir(join(invalidDir, '.dsh'), { recursive: true })
  await writeFile(presetDocumentPath(invalidDir), '{broken', 'utf8')
  const invalid = createHostHarness({
    workspaces: [{
      id: 'ws-1' as WorkspaceId,
      defaultEnvironmentId: 'env-1' as EnvironmentId,
      sessionIds: ['sess-1' as SessionId],
    }],
    directories: new Map([['env-1', invalidDir]]),
    recordedPreset: null,
  })
  apply(invalid.ctx as never)
  await invalid.emitCreated({ id: 'sess-1' as SessionId, ctx: {}, session: invalid.createSession({}) })
  assert.deepEqual(invalid.recomposed, [])
  assert.equal(invalid.warnings.length, 0)

  const failingDir = await temporaryRoot()
  await writeWorkspacePreset(failingDir, 'ghost')
  for (const code of ['agent-preset/not-found', 'agent-preset/invalid']) {
    const error = Object.assign(new Error(`failed: ${code}`), { code })
    const failing = createHostHarness({
      workspaces: [{
        id: 'ws-1' as WorkspaceId,
        defaultEnvironmentId: 'env-1' as EnvironmentId,
        sessionIds: ['sess-1' as SessionId],
      }],
      directories: new Map([['env-1', failingDir]]),
      recordedPreset: null,
      recomposeError: error,
    })
    apply(failing.ctx as never)
    await failing.emitCreated({ id: 'sess-1' as SessionId, ctx: {}, session: failing.createSession({}) })
    assert.deepEqual(failing.recomposed, [])
    assert.equal(failing.warnings.length, 1)
    assert.equal(failing.warnings[0]?.[1], 'ghost')
    assert.equal(failing.warnings[0]?.[2], error)
  }
})

test('unregisters the agent/created listener when disposed', async () => {
  const workspaceDir = await temporaryRoot()
  await writeWorkspacePreset(workspaceDir, 'human-tone')

  const disposers: Array<() => boolean> = []
  const harness = createHostHarness({
    workspaces: [{
      id: 'ws-1' as WorkspaceId,
      defaultEnvironmentId: 'env-1' as EnvironmentId,
      sessionIds: ['sess-1' as SessionId],
    }],
    directories: new Map([['env-1', workspaceDir]]),
    recordedPreset: null,
    currentPreset: 'standard',
  })
  const baseOn = harness.ctx.on
  harness.ctx.on = (event, listener) => {
    const dispose = baseOn(event, listener)
    disposers.push(dispose)
    return dispose
  }

  apply(harness.ctx as never)
  assert.equal(harness.listeners.get('agent/created')?.length, 1)
  assert.equal(disposers.length, 1)
  assert.equal(disposers[0]?.(), true)
  assert.equal(harness.listeners.get('agent/created')?.length, 0)

  await harness.emitCreated({ id: 'sess-1' as SessionId, ctx: {}, session: harness.createSession({}) })
  assert.deepEqual(harness.recomposed, [])
})
