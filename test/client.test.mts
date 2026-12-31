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
  { id: 'ptc' },
  { id: 'chat' },
]

/** Copy `ui-agent-preset` publishes for shipped presets, keyed as its namespace. */
const DISPLAY_DICTIONARY = {
  en: {
    presetStandardName: 'Legacy mode',
    presetAgentName: 'Agent Mode',
    presetMinimalName: 'Minimal mode',
    presetChatName: 'Chat mode',
  },
}

/**
 * A minimal Client host: recorded effects, a locale service, a mounted Remote
 * namespace, the Session and Workspace services, and a context menu registry.
 */
function fakeContext({ stored = 'human-tone', roster = PRESETS, display = true, acpProfileId = null, defaultMode = null } = {}) {
  const menus = []
  const notices = []
  const created = []
  const writes = []
  const reads = []
  const selected = []
  let mounts = 0

  const list = {
    ids: ['blank-1'],
    byId: { 'blank-1': { blank: true, cwd: '/tmp/ws-1' } },
  }
  const workspaces = { items: [{ workspaceId: 'ws-1', path: '/tmp/ws-1', sessionIds: ['blank-1'] }], archivedSessionIds: [] }
  const scopes = new Map([['blank-1', {}], ['blank-2', {}]])
  const sessions = {
    async create(options = {}) {
      created.push({ ...options })
      return 'session-1'
    },
    list: { getSnapshot: () => list },
    scope: id => scopes.get(id),
  }
  sessions.create = sessions.create.bind(sessions)

  const defaults = { defaultMode, agentPreset: stored, acpProfileId }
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
      workspaces: { list: { getSnapshot: () => workspaces } },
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
        notify(text, success, action) {
          notices.push({ text, success, action })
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
  ctx.defaults = defaults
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
  assert.equal(parent.children[0].label, 'Use global default (Legacy mode)')
  assert.equal(parent.children.find(child => child.id === 'preset:ptc').label, 'Agent Mode')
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

const actionFor = async (ctx, id = 'preset:chat') => {
  const [menu] = await menuContribution(ctx).resolve(workspaceTarget, new AbortController().signal)
  return menu.children.find(item => item.id === id)
}

const failed = { ok: false, error: { message: 'offline' } }

test('a saved default survives both kinds of sync failure and retries just the blank session', async () => {
  const ctx = fakeContext()
  await mount(ctx)
  const presets = ctx.remote.agentPresets
  const select = presets.select
  presets.select = async (...args) => {
    await select(...args)
    if (ctx.selected.length === 2) throw new Error('connection lost')
    return failed
  }
  await (await actionFor(ctx)).run()
  assert.equal(ctx.notices.length, 1)
  const [notice] = ctx.notices
  assert.equal(notice.success, false)
  assert.match(notice.text, /saved.*blank session/i)
  assert.equal(notice.action.label, 'Retry sync')
  await ctx.get('sessions').create({ workspaceId: 'ws-1' })
  assert.equal(ctx.created[0].agentPreset, 'chat')
  assert.match((await actionFor(ctx)).label, /✓/)
  await Promise.all([notice.action.run(), notice.action.run()])
  assert.equal(ctx.notices.length, 2)
  assert.equal(ctx.notices[1].success, false)
  presets.select = select
  await ctx.notices[1].action.run()
  assert.equal(ctx.notices.length, 3)
  assert.equal(ctx.notices[2].success, true)
  assert.match(ctx.notices[2].text, /blank session/i)
  assert.ok(!ctx.notices[2].action)
  assert.deepEqual(ctx.selected, Array(3).fill({ sessionId: 'blank-1', agentPreset: 'chat' }))
  assert.deepEqual(ctx.writes, [{ workspaceId: 'ws-1', agentPreset: 'chat' }])
  await unmount(ctx)
})

test('a missed notice leaves a single retry in that workspace menu until it succeeds', async () => {
  const ctx = fakeContext()
  await mount(ctx)
  const select = ctx.remote.agentPresets.select
  ctx.remote.agentPresets.select = async () => failed
  await (await actionFor(ctx, 'global')).run()
  ctx.remote.agentPresets.select = select
  const notice = ctx.notices.pop()
  const other = { ...workspaceTarget, workspaceId: 'ws-2' }
  const [menu] = await menuContribution(ctx).resolve(other, new AbortController().signal)
  assert.ok(!menu.children.some(item => item.id === 'retry-sync'))
  const retry = await actionFor(ctx, 'retry-sync')
  assert.equal(retry?.label, 'Retry sync')
  const reopened = await actionFor(ctx, 'retry-sync')
  await Promise.all([retry.run(), reopened.run(), notice.action.run()])
  assert.deepEqual(ctx.selected, [{ sessionId: 'blank-1', agentPreset: 'standard' }])
  assert.deepEqual(ctx.writes, [{ workspaceId: 'ws-1', agentPreset: null }])
  assert.equal(ctx.notices.length, 1)
  assert.equal(ctx.notices[0].success, true)
  assert.ok(!await actionFor(ctx, 'retry-sync'))
  await unmount(ctx)
})

test('reopening with a changed default retires the retry and all older menu or notice callbacks', async () => {
  const ctx = fakeContext()
  await mount(ctx)
  const select = ctx.remote.agentPresets.select
  ctx.remote.agentPresets.select = async () => failed
  await (await actionFor(ctx)).run()
  ctx.remote.agentPresets.select = select
  const retry = await actionFor(ctx, 'retry-sync')
  assert.ok(retry)
  ctx.defaults.agentPreset = 'ptc'
  assert.ok(!await actionFor(ctx, 'retry-sync'))
  ctx.defaults.agentPreset = 'chat'
  assert.ok(!await actionFor(ctx, 'retry-sync'))
  await retry.run()
  await ctx.notices[0].action.run()
  assert.deepEqual(ctx.selected, [])
  assert.equal(ctx.writes.length, 1)
  await unmount(ctx)
})

test('a rejected save retains the old default and leaves all feedback to the menu failure handler', async () => {
  const ctx = fakeContext()
  await mount(ctx)
  ctx.get('remote:workspaceAgentPresets').write = async () => failed
  const action = await actionFor(ctx)
  await assert.rejects(action.run(), /offline/)
  assert.match(action.failureLabel, /could not save/i)
  assert.deepEqual(ctx.notices, [])
  assert.deepEqual(ctx.selected, [])
  await ctx.get('sessions').create({ workspaceId: 'ws-1' })
  assert.equal(ctx.created[0].agentPreset, 'human-tone')
  await unmount(ctx)
})

function replaceBlank(ctx) {
  const list = ctx.get('sessions').list.getSnapshot()
  list.ids = ['blank-2']
  list.byId['blank-2'] = { blank: true, cwd: workspaceTarget.path }
  ctx.get('workspaces').list.getSnapshot().items[0].sessionIds = ['blank-2']
}

test('an open menu never selects a new blank or another workspace sharing the directory', async () => {
  const ctx = fakeContext()
  await mount(ctx)
  const action = await actionFor(ctx)
  replaceBlank(ctx)
  await action.run()
  const { items } = ctx.get('workspaces').list.getSnapshot()
  items.push({ ...items[0], workspaceId: 'ws-2' })
  items[0].sessionIds = []
  await (await actionFor(ctx, 'preset:ptc')).run()
  assert.equal(ctx.writes.length, 2)
  assert.deepEqual(ctx.selected, [])
  assert.deepEqual(ctx.notices.map(n => n.success), [true, true])
  await unmount(ctx)
})

test('the original blank must still be unstarted when the write completes', async () => {
  const ctx = fakeContext()
  await mount(ctx)
  const api = ctx.get('remote:workspaceAgentPresets')
  const write = api.write
  api.write = async (...args) => {
    const result = await write(...args)
    ctx.get('sessions').list.getSnapshot().byId['blank-1'].blank = false
    return result
  }
  await (await actionFor(ctx)).run()
  assert.deepEqual(ctx.selected, [])
  assert.equal(ctx.notices[0].success, true)
  await unmount(ctx)
})

for (const [reason, change] of Object.entries({
  started: ctx => { ctx.get('sessions').list.getSnapshot().byId['blank-1'].blank = false },
  replaced: replaceBlank,
  moved: ctx => { ctx.get('workspaces').list.getSnapshot().items[0].sessionIds = [] },
  released: ctx => { ctx.get('sessions').scope = () => undefined },
  manual: ctx => { ctx.get('sessions').list.getSnapshot().byId['blank-1'].projectionValues = { agentPreset: 'ptc' } },
  changed: ctx => { ctx.defaults.agentPreset = 'ptc' },
  global: ctx => {
    ctx.remote.agentPresets.list = async () => ({ ok: true, value: { presets: [{ id: 'ptc', isDefault: true }] } })
  },
})) {
  test(`a retry ignores a stale target after the menu reopens (${reason})`, async () => {
    const ctx = fakeContext()
    await mount(ctx)
    const select = ctx.remote.agentPresets.select
    ctx.remote.agentPresets.select = async () => failed
    await (await actionFor(ctx, 'global')).run()
    const retry = ctx.notices[0].action
    assert.ok(retry)
    ctx.remote.agentPresets.select = select
    const menuRetry = await actionFor(ctx, 'retry-sync')
    change(ctx)
    await menuRetry.run()
    await retry.run()
    assert.match(ctx.notices[1].text, /skipped/i)
    assert.ok(!await actionFor(ctx, 'retry-sync'))
    assert.deepEqual(ctx.selected, [])
    assert.deepEqual(ctx.writes, [{ workspaceId: 'ws-1', agentPreset: null }])
    await unmount(ctx)
  })
}

test('a read failure cannot authorize a retry from cache or re-save the default', async () => {
  const ctx = fakeContext()
  await mount(ctx)
  const select = ctx.remote.agentPresets.select
  ctx.remote.agentPresets.select = async () => failed
  await (await actionFor(ctx)).run()
  ctx.remote.agentPresets.select = select
  ctx.get('remote:workspaceAgentPresets').read = async () => failed
  await ctx.notices[0].action.run()
  assert.equal(ctx.notices[1].success, false)
  assert.ok(ctx.notices[1].action)
  assert.deepEqual(ctx.selected, [])
  assert.equal(ctx.writes.length, 1)
  await unmount(ctx)
  await ctx.notices[1].action.run()
  assert.equal(ctx.notices.length, 2)
})

test('a newer save supersedes an in-flight retry even when it selects the same preset', async () => {
  const ctx = fakeContext()
  await mount(ctx)
  const select = ctx.remote.agentPresets.select
  ctx.remote.agentPresets.select = async () => failed
  await (await actionFor(ctx)).run()
  ctx.remote.agentPresets.select = select
  const newer = await actionFor(ctx)
  const pending = Promise.withResolvers()
  ctx.get('remote:workspaceAgentPresets').read = () => pending.promise
  const retry = ctx.notices[0].action.run()
  await newer.run()
  pending.resolve({ ok: true, value: ctx.defaults })
  await retry
  assert.deepEqual(ctx.selected, [{ sessionId: 'blank-1', agentPreset: 'chat' }])
  assert.equal(ctx.notices.length, 2)
  await unmount(ctx)
})

test('a blank that starts while the roster loads is left alone', async () => {
  const ctx = fakeContext()
  await mount(ctx)
  const action = await actionFor(ctx, 'global')
  ctx.remote.agentPresets.list = async () => {
    ctx.get('sessions').list.getSnapshot().byId['blank-1'].running = true
    return { ok: true, value: { presets: PRESETS } }
  }
  await action.run()
  assert.deepEqual(ctx.selected, [])
  await unmount(ctx)
})

test('a Host-locked session cannot offer another sync', async () => {
  const ctx = fakeContext()
  await mount(ctx)
  ctx.remote.agentPresets.select = async () => ({ ok: false, error: { code: 'agent-preset/locked' } })
  await (await actionFor(ctx)).run()
  assert.equal(ctx.notices.length, 1)
  assert.equal(ctx.notices[0].success, false)
  assert.ok(!ctx.notices[0].action)
  assert.match(ctx.notices[0].text, /saved.*blank session/i)
  await unmount(ctx)
})

test('ACP shares the workspace cache, adds new-session mode, and notifies subscribers', async () => {
  const ctx = fakeContext({ acpProfileId: 'gone' })
  await mount(ctx)
  const menu = async () => (await menuContribution(ctx).resolve(workspaceTarget, new AbortController().signal))[0]
  const { getAcpProfileId, getDefaults, subscribe } = ctx.get('workspacePresetDefaults')
  const events = []
  const off = subscribe(event => events.push(event))
  ctx.provide('acpActiveSession', { getAgentRoster: () => ({
    profiles: [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }], defaultProfileId: 'two', defaultMode: 'last',
  }) })
  const group = await menu()
  assert.equal(group.label, 'Default')
  assert.deepEqual(
    group.children.filter(item => item.id === 'mode' || item.id === 'dsh' || item.id === 'acp').map(item => item.label),
    ['New session mode · Global default', 'DSH presets · Human tone', 'ACP agents · Global default'],
  )
  assert.equal(group.children.find(item => item.id === 'mode:global').label, 'Use global default (Last used)')
  assert.equal(group.children.find(item => item.id === 'mode:global').disabled, true)
  assert.equal(await getAcpProfileId('ws-1'), 'gone')
  assert.deepEqual(await getDefaults('ws-1'), { defaultMode: null, agentPreset: 'human-tone', acpProfileId: 'gone' })
  assert.equal(group.children.find(item => item.id === 'acp:global').label, 'Use global default (Two)')

  await group.children.find(item => item.id === 'mode:acp').run()
  assert.deepEqual(ctx.writes.at(-1), { workspaceId: 'ws-1', defaultMode: 'acp' })
  assert.deepEqual(events.at(-1), {
    workspaceId: 'ws-1',
    field: 'defaultMode',
    value: { defaultMode: 'acp', agentPreset: 'human-tone', acpProfileId: 'gone' },
  })
  assert.deepEqual(ctx.selected, [])

  const afterMode = await menu()
  assert.equal(afterMode.children.find(item => item.disabled).label, 'New session mode · ACP agents')
  assert.equal(afterMode.children.find(item => item.id === 'mode:acp').label, 'ACP agents ✓')

  await afterMode.children.find(item => item.label === 'One').run()
  assert.equal(await getAcpProfileId('ws-1'), 'one')
  assert.equal(ctx.reads.length, 2)
  assert.deepEqual(ctx.writes.at(-1), { workspaceId: 'ws-1', acpProfileId: 'one' })
  assert.deepEqual(ctx.selected, [])
  const updated = await menu()
  assert.ok(updated.children.some(item => item.label === 'One ✓'))
  await updated.children.find(item => item.id === 'preset:chat').run()
  assert.equal(await getAcpProfileId('ws-1'), 'one')
  await updated.children.find(item => item.id === 'acp:global').run()
  assert.equal(await getAcpProfileId('ws-1'), null)
  await updated.children.find(item => item.id === 'mode:global').run()
  assert.deepEqual(await getDefaults('ws-1'), { defaultMode: null, agentPreset: 'chat', acpProfileId: null })
  assert.deepEqual(ctx.selected, [{ sessionId: 'blank-1', agentPreset: 'chat' }])
  off()
  ctx.removeService('acpActiveSession')
  assert.equal((await menu()).label, 'Default · Chat mode')
  await unmount(ctx)
})

test('leaves preset ids when the display dictionary is unavailable', async () => {
  const ctx = fakeContext({ stored: 'ptc', display: false })
  await mount(ctx)
  const actions = await menuContribution(ctx).resolve(workspaceTarget, new AbortController().signal)
  assert.equal(actions[0].label, 'Default · ptc')
  assert.equal(actions[0].children.find(child => child.id === 'preset:ptc').label, 'ptc ✓')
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
