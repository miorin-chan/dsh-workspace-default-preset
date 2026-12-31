/**
 * Shared Typert descriptors for `dsh-workspace-default-preset`.
 *
 * The Host registers this manifest and the Client mounts the same invocations.
 * Codecs are strict; only plain JSON crosses the wire.
 *
 * The descriptor interfaces below are the local structural shape of a generated
 * manifest — Typert publishes no type for one (`TYPERT` is typed `unknown` in
 * every generated artifact). Builds only encode behavior, so the shape mirrors
 * what this bundle's registry call consumes.
 */

const PACKAGE = 'dsh-workspace-default-preset'

/** Strict boundary codec carried by one parameter or result. Internal shape, verified against 0.2.2-rc.5. */
interface StrictCodec<Value = unknown> {
  readonly mode: 'strict'
  readonly typeSymbol: string
  readonly schema: { parse(value: unknown): Value }
  create(): { parse(value: unknown): Value }
}

/**
 * Build one strict codec around a parser.
 * @param name - type symbol suffix.
 * @param parse - boundary parser.
 * @returns a strict codec with the schema factory the loader requires.
 */
const codec = <Value>(name: string, parse: (value: unknown) => Value): StrictCodec<Value> => ({
  mode: 'strict',
  typeSymbol: `${PACKAGE}#${name}`,
  schema: { parse },
  create: () => ({ parse }),
})

/** One JSON-source parameter of a direct invocation. Internal shape, verified against 0.2.2-rc.5. */
interface TypertParameter<Value = unknown> {
  readonly name: string
  readonly wire: string
  readonly source: 'json'
  readonly codec: StrictCodec<Value>
}

/** One direct invocation record of the manifest. Internal shape, verified against 0.2.2-rc.5. */
interface TypertInvocation {
  readonly id: string
  readonly service: string
  readonly namespace: string
  readonly method: string
  readonly invocation: { readonly kind: 'direct' }
  readonly parameters: readonly TypertParameter[]
  readonly result: StrictCodec
}

/** Generated-service reflection of one package face; this hand-written manifest reflects none. */
interface TypertModel {
  readonly services: readonly never[]
  readonly events: readonly never[]
  readonly objects: readonly never[]
}

/** Strict manifest registered by `typert-loader` from the package's `./typert` export. */
export interface TypertManifest {
  readonly package: string
  readonly face: 'host'
  readonly schemas: readonly never[]
  readonly model: TypertModel
  readonly invocations: readonly TypertInvocation[]
  readonly events: readonly never[]
  readonly objects: readonly never[]
}

/** @param value - candidate wire value. */
const workspaceId = (value: unknown): string => {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError('workspaceId must be a non-empty string')
  }
  return value
}

/** @param value - candidate wire value. */
const presetOrNull = (value: unknown): string | null => {
  if (value === null) return null
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 200) {
    throw new TypeError('expected a non-empty preset id or null')
  }
  return value
}

/** Allowed workspace default new-session executor modes. */
export type WorkspaceDefaultMode = 'native' | 'acp'

/** @param value - candidate wire value. */
const defaultModeOrNull = (value: unknown): WorkspaceDefaultMode | null => {
  if (value === null || value === undefined) return null
  if (value === 'native' || value === 'acp') return value
  throw new TypeError('expected "native", "acp", or null')
}

/** One decoded preset result. */
export interface WorkspaceAgentPresetValue {
  readonly defaultMode: WorkspaceDefaultMode | null
  readonly agentPreset: string | null
  readonly acpProfileId: string | null
}

export type PresetField = keyof WorkspaceAgentPresetValue

const presetField = (field: unknown): PresetField => {
  if (field !== 'defaultMode' && field !== 'agentPreset' && field !== 'acpProfileId') {
    throw new TypeError('unknown preset field')
  }
  return field
}

/** @param value - candidate result. */
const presetResult = (value: unknown): WorkspaceAgentPresetValue => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('agent preset result must be an object')
  }
  return {
    defaultMode: defaultModeOrNull(Reflect.get(value, 'defaultMode')),
    agentPreset: presetOrNull(Reflect.get(value, 'agentPreset')),
    acpProfileId: presetOrNull(Reflect.get(value, 'acpProfileId')),
  }
}

const presetResultCodec = codec('WorkspaceAgentPreset', presetResult)

const parameter = (name: string, parse: (value: unknown) => unknown): TypertParameter => ({
  name,
  wire: name,
  source: 'json',
  codec: codec(name, parse),
})

/** Strict manifest registered by `typert-loader` from the package's `./typert` export. */
export const TYPERT: TypertManifest = {
  package: PACKAGE,
  face: 'host',
  schemas: [],
  model: {
    services: [],
    events: [],
    objects: [],
  },
  invocations: [
    {
      id: `${PACKAGE}#workspaceAgentPresets/read`,
      service: 'workspaceAgentPresets',
      namespace: 'workspaceAgentPresets',
      method: 'read',
      invocation: { kind: 'direct' },
      parameters: [parameter('workspaceId', workspaceId)],
      result: presetResultCodec,
    },
    {
      id: `${PACKAGE}#workspaceAgentPresets/write`,
      service: 'workspaceAgentPresets',
      namespace: 'workspaceAgentPresets',
      method: 'write',
      invocation: { kind: 'direct' },
      parameters: [
        parameter('workspaceId', workspaceId),
        parameter('field', presetField),
        parameter('id', presetOrNull),
      ],
      result: presetResultCodec,
    },
  ],
  events: [],
  objects: [],
}

export default TYPERT
