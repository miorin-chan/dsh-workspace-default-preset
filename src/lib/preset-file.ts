/**
 * Reads and writes one Workspace's default Agent preset.
 *
 * The file lives inside the Workspace so the choice travels with the
 * directory: `<workspace>/.dsh/agent-preset.json`. A missing, unreadable, or
 * malformed file means "no Workspace default" and never blocks a new Session.
 */

import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { PresetField, WorkspaceAgentPresetValue, WorkspaceDefaultMode } from './typert.js'

const EMPTY: WorkspaceAgentPresetValue = { defaultMode: null, agentPreset: null, acpProfileId: null }

/** Relative path of the Workspace-owned preset document. */
export const PRESET_RELATIVE_PATH = join('.dsh', 'agent-preset.json')

/** Longest preset id accepted from the document or the Client. */
export const MAX_PRESET_ID_LENGTH = 200

/** The `code` of a thrown filesystem error, when it carries one. */
function errorCodeOf(error: unknown): string | undefined {
  if (error === null || typeof error !== 'object') return undefined
  const code: unknown = Reflect.get(error, 'code')
  return typeof code === 'string' ? code : undefined
}

/**
 * Absolute path of the preset document inside one Workspace directory.
 * @param directory - absolute Workspace directory.
 * @returns the document path.
 */
export function presetDocumentPath(directory: string): string {
  return join(directory, PRESET_RELATIVE_PATH)
}

/**
 * Normalize one preset id from untrusted input.
 * @param value - candidate preset id.
 * @returns the trimmed id, or null when it cannot be a preset id.
 */
export function normalizePresetId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const id = value.trim()
  if (id.length === 0 || id.length > MAX_PRESET_ID_LENGTH) return null
  // Preset ids are single-line slugs; a newline would only split our file.
  if (/[\u0000-\u001f\u007f]/u.test(id)) return null
  return id
}

/**
 * Normalize one workspace default mode from untrusted input.
 * @param value - candidate mode value.
 * @returns `'native'`, `'acp'`, or null when unset or invalid.
 */
export function normalizeDefaultMode(value: unknown): WorkspaceDefaultMode | null {
  if (typeof value !== 'string') return null
  const mode = value.trim()
  return mode === 'native' || mode === 'acp' ? mode : null
}

/**
 * Parse one preset document.
 * @param text - file contents.
 * @returns defaults with malformed fields ignored individually.
 */
export function parsePresetDocument(text: string): WorkspaceAgentPresetValue {
  let document: unknown
  try {
    document = JSON.parse(text)
  } catch {
    return EMPTY
  }
  if (document === null || typeof document !== 'object' || Array.isArray(document)) return EMPTY
  return {
    defaultMode: normalizeDefaultMode(Reflect.get(document, 'defaultMode')),
    agentPreset: normalizePresetId(Reflect.get(document, 'agentPreset')),
    acpProfileId: normalizePresetId(Reflect.get(document, 'acpProfileId')),
  }
}

/**
 * Read one Workspace's default preset.
 * @param directory - absolute Workspace directory.
 * @returns both defaults, with null for each unset field.
 */
export async function readWorkspacePreset(directory: string): Promise<WorkspaceAgentPresetValue> {
  try {
    return parsePresetDocument(await readFile(presetDocumentPath(directory), 'utf8'))
  } catch {
    return EMPTY
  }
}

/**
 * Write or clear one Workspace's default preset.
 * @param directory - absolute Workspace directory.
 * @param presetId - preset to store, or null to remove the Workspace default.
 * @param field - which default to change.
 * @returns both values now stored.
 */
export async function writeWorkspacePreset(
  directory: string, presetId: string | null, field: PresetField = 'agentPreset',
): Promise<WorkspaceAgentPresetValue> {
  const file = presetDocumentPath(directory)
  const current = await readWorkspacePreset(directory)
  const next: WorkspaceAgentPresetValue = field === 'defaultMode'
    ? { ...current, defaultMode: normalizeDefaultMode(presetId) }
    : { ...current, [field]: presetId }
  if (next.defaultMode === null && next.agentPreset === null && next.acpProfileId === null) {
    try {
      await unlink(file)
    } catch (error) {
      if (errorCodeOf(error) !== 'ENOENT') throw error
    }
    return next
  }
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    const document = {
      ...(next.defaultMode === null ? {} : { defaultMode: next.defaultMode }),
      ...(next.agentPreset === null ? {} : { agentPreset: next.agentPreset }),
      ...(next.acpProfileId === null ? {} : { acpProfileId: next.acpProfileId }),
    }
    await writeFile(temporary, JSON.stringify(document, null, 2) + '\n', 'utf8')
    await rename(temporary, file)
  } catch (error) {
    await unlink(temporary).catch(() => undefined)
    throw error
  }
  return next
}
