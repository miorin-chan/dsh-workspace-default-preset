import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  assertEightLocaleParity,
  createTestContext,
  loadClientBundle,
} from '@miorin/dsh-plugin-test-kit'

const { plugin } = loadClientBundle(new URL('../client.js', import.meta.url), {
  expectedId: '@miorin/dsh-workspace-default-preset',
})

const PRESETS = [
  { id: 'standard', isDefault: true },
  { id: 'human-tone', name: 'Human tone', isDefault: false },
  { id: 'cordis' },
  { id: 'chat' },
]

/** Copy `ui-agent-preset` publishes for shipped presets, keyed as its namespace. */
const DISPLAY_DICTIONARY = {
  en: {
    presetStandardName: 'Standard mode',
    presetPtcName: 'PTC mode',
    presetMinimalName: 'Minimal mode',
    presetCordisName: 'Creator mode',
    presetChatName: 'Chat mode',
  },
}

/**
 * A minimal Client host: recorded effects, a locale service, a mounted Remote
 * namespace, the Session and Workspace services, and a context menu registry.
 */
function fakeContext({ stored = 'human-tone', roster = PRESETS, display = true, acpProfileId = null } = {}) {
  const menus = []
  const notices = []
  const created = []
  const writes = []
  const reads = []
  const selected = []
  let mounts = 0

  const sessions = {
    async create(options = {}) {
      created.push({ ...options })
      return 'session-1'
    },
    list: {
      getSnapshot: () => ({
        ids: ['blank-1'],
        byId: { 'blank-1': { blank: true, cwd: '/tmp/ws-1' } },
      }),
    },
    scope: id => (id === 'blank-1' ? {} : undefined),
  }
  sessions.create = sessions.create.bind(sessions)

  const defaults = { agentPreset: stored, acpProfileId }
  const api = {
    async read(workspaceId) {
      reads.push(workspaceId)
      return { ok: true, value: { ...defaults } }
    },
    async write(workspaceId, field, id) {
      writes.push({ workspaceId, [field]: id })
      defaults[field] = id
      return { ok: true, value: { ...defaults } }
    },
  }

  const ctx = createTestContext({
    activeLocale: 'en',
    services: {
      sessions,
      workspaces: { list: { getSnapshot: () => ({ items: [{ workspaceId: 'ws-1', path: '/tmp/ws-1' }] }) } },
      remote: {
        async $mount(contribution) {
          mounts += 1
          assert.equal(contribution.package, 'dsh-workspace-default-preset')
          ctx.provide('remote:workspaceAgentPresets', api)
          return () => ctx.removeService('remote:workspaceAgentPresets')
        },
        agentPresets: {
          async list() {
            return { ok: true, value: { presets: roster } }
          },
          async select(sessionId, agentPreset) {
            selected.push({ sessionId, agentPreset })
            return { ok: true, value: agentPreset }
          },
        },
      },
      contextMenus: {
        register(contribution) {
          menus.push(contribution)
          return () => {
            const index = menus.indexOf(contribution)
            if (index >= 0) menus.splice(index, 1)
          }
        },
        notify(text, success) {
          notices.push({ text, success })
        },
      },
    },
  })
  if (display) {
    ctx.effect(() => ctx.locale.register('settings.agentPreset', DISPLAY_DICTIONARY), 'display dictionary')
  }
  ctx.sessionCreateCount = () => created.length
  ctx.created = created
  ctx.writes = writes
  ctx.reads = reads
  ctx.selected = selected
  ctx.menus = menus
  ctx.notices = notices
  ctx.mounts = () => mounts
  return ctx
}

/** Run `apply` and wait for the asynchronous Remote mount. */
async function mount(context) {
  plugin.apply(context)
  await Promise.resolve()
  await Promise.resolve()
}

/** Dispose the test context and wait for the async Remote unmount. */
async function unmount(context) {
  await context.dispose()
  await Promise.resolve()
  await Promise.resolve()
  context.assertClean()
}

const menuContribution = context => context.menus.find(entry => entry.id === 'workspace.agent-preset')
const workspaceTarget = { workspaceId: 'ws-1', path: '/tmp/ws-1', displayTitle: 'ws-1' }

test('declares the services it injects', () => {
  assert.deepEqual(plugin.inject, ['locale', 'contextMenus', 'slots', 'remote', 'remote:agentPresets', 'sessions', 'workspaces'])
})

test('registers eight locales and releases them on unload', async () => {
  const ctx = fakeContext()
  await mount(ctx)
  assertEightLocaleParity(ctx.locale.getNamespace('dsh-workspace-default-preset'))
  const labels = ctx.locale.bind('dsh-workspace-default-preset')
  for (const language of ['en', 'zh', 'ja', 'de', 'es', 'fr', 'pt', 'ru']) {
    assert.ok(labels(`missing-${language}`), 'bind returns a translator')
  }
  await unmount(ctx)
})

test('injects the workspace default into sessions.create when the caller supplies none', async () => {
  const ctx = fakeContext()
  await mount(ctx)
  const sessions = ctx.get('sessions')
  await sessions.create({ workspaceId: 'ws-1' })
  assert.equal(ctx.created[0].agentPreset, 'human-tone')
  await sessions.create({ cwd: '/tmp/ws-1' })
  assert.equal(ctx.created[1].agentPreset, 'human-tone')
  await sessions.create({ workspaceId: 'ws-1', agentPreset: 'standard' })
  assert.equal(ctx.created[2].agentPreset, 'standard')
  await sessions.create({ cwd: '/tmp/other' })
  assert.equal(ctx.created[3].agentPreset, undefined)
  await unmount(ctx)
})

test('falls back once when the stored workspace preset no longer resolves', async () => {
  const ctx = fakeContext({ stored: 'ghost' })
  const sessions = ctx.get('sessions')
  const original = sessions.create
  let attempts = 0
  sessions.create = async (options = {}) => {
    attempts += 1
    if (attempts === 1 && options.agentPreset === 'ghost') {
      const error = new Error('unknown agent preset')
      error.code = 'agent-preset/not-found'
      throw error
    }
    return original(options)
  }
  await mount(ctx)
  assert.equal(await sessions.create({ workspaceId: 'ws-1' }), 'session-1')
  assert.equal(attempts, 2)
  assert.equal(ctx.created.length, 1)
  assert.equal(ctx.created[0].agentPreset, undefined)
  await unmount(ctx)
})

test('workspace menu lists presets and writes the chosen default', async () => {
  const ctx = fakeContext({ stored: null })
  await mount(ctx)
  const contribution = menuContribution(ctx)
  assert.ok(contribution, 'registers a workspace context menu contribution')
  assert.equal(contribution.target, 'workspace')

  const actions = await contribution.resolve(workspaceTarget, new AbortController().signal)
  assert.equal(actions.length, 1)
  const [parent] = actions
  assert.equal(parent.label, 'Default · Global default')
  assert.equal(parent.children.length, PRESETS.length + 1)
  assert.equal(parent.children[0].label, 'Use global default (Standard mode)')
  assert.equal(parent.children.find(child => child.id === 'preset:cordis').label, 'Creator mode')
  assert.equal(parent.children.find(child => child.id === 'preset:chat').label, 'Chat mode')
  assert.equal(parent.children[0].disabled, true, 'the global action is disabled while no workspace default is set')
  for (const child of parent.children) {
    assert.deepEqual(child.icon, { key: 'dsh-workspace-default-preset.preset' })
  }
  assert.deepEqual(parent.icon, { key: 'dsh-workspace-default-preset.preset' })
  assert.deepEqual(
    ctx.slots.entries('contextMenu.icon').map(entry => entry.options),
    [{ name: 'contextMenu.icon', key: 'dsh-workspace-default-preset.preset' }],
  )

  const human = parent.children.find(child => child.id === 'preset:human-tone')
  assert.equal(human.label, 'Human tone')
  await human.run()
  assert.deepEqual(ctx.writes, [{ workspaceId: 'ws-1', agentPreset: 'human-tone' }])
  assert.deepEqual(ctx.selected, [{ sessionId: 'blank-1', agentPreset: 'human-tone' }])
  assert.equal(ctx.notices.at(-1).success, true)
  assert.match(ctx.notices.at(-1).text, /Human tone/)

  const refreshed = await contribution.resolve(workspaceTarget, new AbortController().signal)
  assert.equal(refreshed[0].label, 'Default · Human tone')
  const current = refreshed[0].children.find(child => child.id === 'preset:human-tone')
  assert.match(current.label, /✓/)
  await refreshed[0].children[0].run()
  assert.deepEqual(ctx.writes.at(-1), { workspaceId: 'ws-1', agentPreset: null })
  assert.deepEqual(ctx.selected.at(-1), { sessionId: 'blank-1', agentPreset: 'standard' })
  const cleared = await contribution.resolve(workspaceTarget, new AbortController().signal)
  assert.equal(cleared[0].label, 'Default · Global default')
  await unmount(ctx)
})

test('ACP shares the workspace cache but only DSH changes select a native preset', async () => {
  const ctx = fakeContext({ acpProfileId: 'gone' })
  await mount(ctx)
  const menu = async () => (await menuContribution(ctx).resolve(workspaceTarget, new AbortController().signal))[0]
  const { getAcpProfileId } = ctx.get('workspacePresetDefaults')
  ctx.provide('acpActiveSession', { getAgentRoster: () => ({
    profiles: [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }], defaultProfileId: 'two',
  }) })
  const group = await menu()
  assert.equal(group.label, 'Default')
  assert.deepEqual(group.children.filter(item => item.disabled).map(item => item.label), [
    'DSH presets · Human tone', 'ACP agents · Global default',
  ])
  assert.equal(await getAcpProfileId('ws-1'), 'gone')
  assert.equal(group.children.find(item => item.id === 'acp:global').label, 'Use global default (Two)')
  await group.children.find(item => item.label === 'One').run()
  assert.equal(await getAcpProfileId('ws-1'), 'one')
  assert.equal(ctx.reads.length, 1)
  assert.deepEqual(ctx.writes, [{ workspaceId: 'ws-1', acpProfileId: 'one' }])
  assert.deepEqual(ctx.selected, [])
  const updated = await menu()
  assert.ok(updated.children.some(item => item.label === 'One ✓'))
  await updated.children.find(item => item.id === 'preset:chat').run()
  assert.equal(await getAcpProfileId('ws-1'), 'one')
  await updated.children.find(item => item.id === 'acp:global').run()
  assert.equal(await getAcpProfileId('ws-1'), null)
  assert.deepEqual(ctx.selected, [{ sessionId: 'blank-1', agentPreset: 'chat' }])
  ctx.removeService('acpActiveSession')
  assert.equal((await menu()).label, 'Default · Chat mode')
  await unmount(ctx)
})

test('leaves preset ids when the display dictionary is unavailable', async () => {
  const ctx = fakeContext({ stored: 'cordis', display: false })
  await mount(ctx)
  const actions = await menuContribution(ctx).resolve(workspaceTarget, new AbortController().signal)
  assert.equal(actions[0].label, 'Default · cordis')
  assert.equal(actions[0].children.find(child => child.id === 'preset:cordis').label, 'cordis ✓')
  await unmount(ctx)
})

test('unloading restores sessions.create and withdraws the menu', async () => {
  const ctx = fakeContext()
  const sessions = ctx.get('sessions')
  const original = sessions.create
  await mount(ctx)
  assert.notEqual(sessions.create, original)
  await unmount(ctx)
  assert.equal(sessions.create, original)
  assert.equal(ctx.mounts(), 1)
  assert.equal(ctx.get('remote:workspaceAgentPresets'), undefined)
  assert.equal(ctx.menus.length, 0)
})
