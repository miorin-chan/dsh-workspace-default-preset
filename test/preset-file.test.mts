import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import {
  MAX_PRESET_ID_LENGTH,
  PRESET_RELATIVE_PATH,
  normalizePresetId,
  parsePresetDocument,
  presetDocumentPath,
  readWorkspacePreset,
  writeWorkspacePreset,
} from '../lib/preset-file.js'
import { createWorkspaceAgentPresetService } from '../lib/service.js'

const roots = []
const temporaryRoot = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-workspace-default-preset-'))
  roots.push(directory)
  return directory
}
after(async () => {
  await Promise.all(roots.map(directory => rm(directory, { recursive: true, force: true })))
})

test('normalizes preset ids without accepting unusable values', () => {
  assert.equal(normalizePresetId('  standard  '), 'standard')
  assert.equal(normalizePresetId('human-tone'), 'human-tone')
  assert.equal(normalizePresetId(''), null)
  assert.equal(normalizePresetId('   '), null)
  assert.equal(normalizePresetId(undefined), null)
  assert.equal(normalizePresetId(42), null)
  assert.equal(normalizePresetId('a\nb'), null)
  assert.equal(normalizePresetId('x'.repeat(MAX_PRESET_ID_LENGTH + 1)), null)
})

test('parses strict documents and ignores malformed ones', () => {
  assert.deepEqual(parsePresetDocument('{"agentPreset":"standard","extra":true}'), { agentPreset: 'standard', acpProfileId: null })
  assert.deepEqual(parsePresetDocument('{"agentPreset":42,"acpProfileId":"one"}'), { agentPreset: null, acpProfileId: 'one' })
  for (const text of ['{"agentPreset":"  "}', '{"other":"standard"}', '[]', 'null', '{']) {
    assert.deepEqual(parsePresetDocument(text), { agentPreset: null, acpProfileId: null })
  }
})

test('stores the document under the workspace .dsh directory', async () => {
  const workspace = await temporaryRoot()
  assert.equal(presetDocumentPath(workspace), join(workspace, PRESET_RELATIVE_PATH))
  const document = async () => JSON.parse(await readFile(presetDocumentPath(workspace), 'utf8'))
  await writeWorkspacePreset(workspace, 'standard')
  assert.deepEqual(await document(), { agentPreset: 'standard' })
  await writeWorkspacePreset(workspace, 'one', 'acpProfileId')
  assert.deepEqual(await document(), { agentPreset: 'standard', acpProfileId: 'one' })
  await writeWorkspacePreset(workspace, null)
  assert.deepEqual(await document(), { acpProfileId: 'one' })
  await writeWorkspacePreset(workspace, null, 'acpProfileId')
  await assert.rejects(document(), { code: 'ENOENT' })
  await writeWorkspacePreset(workspace, null)
})

test('a malformed workspace document reads as no workspace default', async () => {
  const workspace = await temporaryRoot()
  await mkdir(join(workspace, '.dsh'), { recursive: true })
  await writeFile(presetDocumentPath(workspace), '{not json', 'utf8')
  assert.deepEqual(await readWorkspacePreset(workspace), { agentPreset: null, acpProfileId: null })
})

test('the service resolves workspace ids through the registry', async () => {
  const workspace = await temporaryRoot()
  const ctx = {
    workspaceRegistry: {
      get(id) {
        return id === 'ws-1' ? { id, defaultEnvironmentId: 'env-1' } : undefined
      },
      environments: {
        mainDirectory(envId) {
          if (envId !== 'env-1') throw new Error(`unknown environment: ${envId}`)
          return workspace
        },
      },
    },
    get(name) {
      return name === 'agentPresets'
        ? { list: async () => [{ id: 'standard' }, { id: 'human-tone' }] }
        : undefined
    },
  }
  const service = createWorkspaceAgentPresetService(ctx)
  assert.equal(service.typertRemote.namespace, 'workspaceAgentPresets')
  assert.equal(service.typertRemote.service, service)

  assert.deepEqual(await service.read('ws-1'), { agentPreset: null, acpProfileId: null })
  await Promise.all([service.write('ws-1', 'agentPreset', 'human-tone'), service.write('ws-1', 'acpProfileId', 'one')])
  assert.deepEqual(await service.read('ws-1'), { agentPreset: 'human-tone', acpProfileId: 'one' })
  assert.deepEqual(await service.write('ws-1', 'acpProfileId', null), { agentPreset: 'human-tone', acpProfileId: null })

  await assert.rejects(service.read('missing'), /unknown workspace/)
  await assert.rejects(service.write('ws-1', 'agentPreset', 'ghost'), /unknown agent preset/)
  await assert.rejects(service.write('ws-1', 'agentPreset', '   '), /agentPreset/)
  await assert.rejects(service.write('ws-1', 'acpProfileId', 'bad\nid'), /acpProfileId/)
  assert.deepEqual(await service.read('ws-1'), { agentPreset: 'human-tone', acpProfileId: null })
  await assert.rejects(service.read(''), /workspaceId/)
})
