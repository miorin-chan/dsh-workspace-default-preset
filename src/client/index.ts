/**
 * Browser half of `dsh-workspace-default-preset`.
 *
 * DSH exposes one Agent-preset default for the whole installation: the
 * registry resolves an omitted `agentPreset` to `selectedDefault`, then to the
 * deployment default. A Workspace therefore has no default of its own. This
 * module adds that layer without touching the Host resolution order:
 *
 * - Every new Session passes through one Client method, `sessions.create`.
 *   It is the choke point used by `uiWorkspace.startSession`,
 *   `openWorkspace`, `connectWorkspace` and the Workspace picker. Wrapping it
 *   injects the Workspace preset only when the caller supplied none, so an
 *   explicit choice (the creator flow, a restored blank Session, another
 *   plugin) keeps precedence.
 * - The Workspace context menu gains a `默认预设` submenu. The value is stored
 *   by the Host half in `<workspace>/.dsh/agent-preset.json` through a
 *   hand-written Remote namespace mounted below (`remote.workspaceAgentPresets`).
 *
 * The submenu speaks the product's own preset vocabulary: shipped presets
 * resolve their names through the `settings.agentPreset` dictionary that
 * ui-agent-preset registers (the shipped-id keys `presetDisplayText` uses),
 * custom presets keep the name they published, and every row carries the preset glyph
 * from `@deepseek-ai/dsh-client-ui-primitives` through the shared
 * `contextMenu.icon` slot. Both are optional: an unavailable module leaves the
 * menu working with the roster name/id and no glyph.
 *
 * Fail-safety: a missing namespace, unreadable file, or stale preset id
 * degrades to the global default. A rejected explicit preset is retried once
 * without it. None of these paths throws into the Session-opening UI.
 *
 * Seam: `sessions.create` is a public `ISessions` method on a plain object
 * service. The context menu target `workspace` is declared by ui-workspace
 * and resolved against `{ workspaceId, path, displayTitle }`; the menu action
 * shape is the documented `MenuContribution`. Only the shared Client modules
 * `react` and `@deepseek-ai/dsh-client-ui-primitives` are required; both are
 * optional at runtime.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { AgentPresetRoster, BuiltInPresetCopyKey } from '@deepseek-ai/dsh-agent-preset-registry/types'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { ContextMenuTargetMap, MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ReactNode } from 'react'
import { TYPERT, type PresetField, type WorkspaceAgentPresetValue } from '../lib/typert.js'
// Type-only pulls that declare the Client services and menu target this module
// reads: `remote` (gateway), `remote.agentPresets`, `sessions`, `workspaces`,
// `locale`, `contextMenus`, `slots`, and the `workspace` menu target.
import type {} from '@deepseek-ai/dsh-agent-preset-registry/remote'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'

const NS = 'dsh-workspace-default-preset'
const REMOTE_KEY = 'remote:workspaceAgentPresets'
const MENU_ORDER = 250
const ICON_KEY = NS + '.preset'
const DISPLAY_NAMESPACE = 'settings.agentPreset'
const PRESET_ERROR_CODES = new Set(['agent-preset/not-found', 'agent-preset/invalid'])

/** The React face this module calls; the shell's module table provides React. Internal shape, verified against 0.2.2-rc.5. */
interface ReactModule {
  createElement(type: unknown, props?: Record<string, unknown> | null): ReactNode
}

/** Narrow the module-table React value to the one call this module makes. */
const isReactModule = (value: unknown): value is ReactModule =>
  typeof value === 'object' && value !== null && typeof Reflect.get(value, 'createElement') === 'function'

let React: unknown
let primitives: unknown
try { React = require('react') } catch { React = undefined }
try { primitives = require('@deepseek-ai/dsh-client-ui-primitives') } catch { primitives = undefined }
/** The preset glyph component the primitives module publishes, when it publishes one. */
const glyph: unknown = primitives !== null && typeof primitives === 'object'
  ? Reflect.get(primitives, 'IconAgentPresetOutlineRegular')
  : undefined
const PresetGlyph = isReactModule(React) && typeof glyph === 'function'
  ? (): ReactNode => React.createElement(glyph, { size: 16 })
  : (): ReactNode => null

/** Visible text this module renders itself; plugin-meta text lives in locale/*.json. */
type LabelKey =
  | 'menuTitle'
  | 'menuMode'
  | 'modeLast'
  | 'noticeMode'
  | 'menuDsh'
  | 'menuAcp'
  | 'noticeAcp'
  | 'menuGlobal'
  | 'menuGlobalPlain'
  | 'menuUnavailable'
  | 'noticeSaved'
  | 'noticeGlobal'
  | 'noticeFailed'
  | 'noticeSyncFailed'
  | 'retrySync'
  | 'noticeSynced'
  | 'noticeSyncSkipped'
type OfficialLocaleId = 'en' | 'zh' | 'ja' | 'de' | 'es' | 'fr' | 'pt' | 'ru'

const LABELS: Record<OfficialLocaleId, Record<LabelKey, string>> = {
  en: {
    menuTitle: 'Default',
    menuMode: 'New session mode',
    modeLast: 'Last used',
    noticeMode: 'Workspace new-session mode: {preset}',
    menuDsh: 'DSH presets',
    menuAcp: 'ACP agents',
    noticeAcp: 'Workspace ACP default: {preset}',
    menuGlobal: 'Use global default ({preset})',
    menuGlobalPlain: 'Global default',
    menuUnavailable: 'No agent presets are available',
    noticeSaved: 'New sessions in this workspace use {preset}',
    noticeGlobal: 'Workspace default cleared; new sessions use the global default',
    noticeFailed: 'Could not save the workspace default',
    noticeSyncFailed: 'Workspace default saved. The blank session could not switch presets.',
    retrySync: 'Retry sync',
    noticeSynced: 'Blank session preset updated',
    noticeSyncSkipped: 'Sync skipped because the session or preset changed',
  },
  zh: {
    menuTitle: '默认',
    menuMode: '新会话模式',
    modeLast: '上次使用的模式',
    noticeMode: '工作区新会话默认模式已设为「{preset}」',
    menuDsh: 'DSH 预设',
    menuAcp: 'ACP 智能体',
    noticeAcp: '工作区默认 ACP 智能体已设为「{preset}」',
    menuGlobal: '使用全局默认（{preset}）',
    menuGlobalPlain: '全局默认',
    menuUnavailable: '当前没有可用的智能体预设',
    noticeSaved: '该工作区的新会话将使用「{preset}」',
    noticeGlobal: '已清除工作区默认；新会话使用全局默认',
    noticeFailed: '无法保存工作区默认值',
    noticeSyncFailed: '默认预设已保存，当前空白会话未能切换预设。',
    retrySync: '重试同步',
    noticeSynced: '已更新空白会话的预设',
    noticeSyncSkipped: '会话或预设已变化，已跳过同步',
  },
  ja: {
    menuTitle: '既定',
    menuMode: '新規セッションのモード',
    modeLast: '前回使用したモード',
    noticeMode: 'ワークスペースの新規セッションのモードを「{preset}」に設定しました',
    menuDsh: 'DSH プリセット',
    menuAcp: 'ACP エージェント',
    noticeAcp: 'ワークスペースの既定の ACP エージェントを「{preset}」に設定しました',
    menuGlobal: 'グローバル既定値を使用 ({preset})',
    menuGlobalPlain: 'グローバル既定値',
    menuUnavailable: '利用できる Agent プリセットがありません',
    noticeSaved: 'このワークスペースの新規セッションは {preset} を使用します',
    noticeGlobal: 'ワークスペース既定値を解除しました。新規セッションはグローバル既定値を使用します',
    noticeFailed: 'ワークスペース既定値を保存できませんでした',
    noticeSyncFailed: '既定のプリセットを保存しました。空のセッションのプリセットを切り替えられませんでした。',
    retrySync: '同期を再試行',
    noticeSynced: '空のセッションのプリセットを更新しました',
    noticeSyncSkipped: 'セッションまたはプリセットが変更されたため、同期をスキップしました',
  },
  de: {
    menuTitle: 'Standard',
    menuMode: 'Modus für neue Sitzungen',
    modeLast: 'Zuletzt verwendet',
    noticeMode: 'Modus für neue Sitzungen in diesem Arbeitsbereich: {preset}',
    menuDsh: 'DSH-Voreinstellungen',
    menuAcp: 'ACP-Agenten',
    noticeAcp: 'ACP-Standard für diesen Arbeitsbereich: {preset}',
    menuGlobal: 'Globalen Standard verwenden ({preset})',
    menuGlobalPlain: 'Globaler Standard',
    menuUnavailable: 'Keine Agent-Presets verfügbar',
    noticeSaved: 'Neue Sitzungen in diesem Arbeitsbereich verwenden {preset}',
    noticeGlobal: 'Arbeitsbereichsstandard entfernt; neue Sitzungen verwenden den globalen Standard',
    noticeFailed: 'Der Arbeitsbereichsstandard konnte nicht gespeichert werden',
    noticeSyncFailed: 'Standard gespeichert. Die leere Sitzung konnte die Voreinstellung nicht wechseln.',
    retrySync: 'Synchronisierung wiederholen',
    noticeSynced: 'Voreinstellung der leeren Sitzung aktualisiert',
    noticeSyncSkipped: 'Synchronisierung übersprungen, da sich die Sitzung oder Voreinstellung geändert hat',
  },
  es: {
    menuTitle: 'Predeterminado',
    menuMode: 'Modo de nueva sesión',
    modeLast: 'Último usado',
    noticeMode: 'Modo de nueva sesión del espacio de trabajo: {preset}',
    menuDsh: 'Preajustes de DSH',
    menuAcp: 'Agentes ACP',
    noticeAcp: 'Agente ACP predeterminado del espacio de trabajo: {preset}',
    menuGlobal: 'Usar el predeterminado global ({preset})',
    menuGlobalPlain: 'Predeterminado global',
    menuUnavailable: 'No hay presets de agente disponibles',
    noticeSaved: 'Las sesiones nuevas de este espacio de trabajo usan {preset}',
    noticeGlobal: 'Predeterminado del espacio de trabajo borrado; las sesiones nuevas usan el global',
    noticeFailed: 'No se pudo guardar el predeterminado del espacio de trabajo',
    noticeSyncFailed: 'Se guardó el ajuste predeterminado. No se pudo aplicar a la sesión vacía.',
    retrySync: 'Reintentar sincronización',
    noticeSynced: 'Se actualizó el ajuste de la sesión vacía',
    noticeSyncSkipped: 'Se omitió la sincronización porque cambió la sesión o el ajuste',
  },
  fr: {
    menuTitle: 'Par défaut',
    menuMode: 'Mode de nouvelle session',
    modeLast: 'Dernier utilisé',
    noticeMode: 'Mode de nouvelle session de cet espace de travail : {preset}',
    menuDsh: 'Préréglages DSH',
    menuAcp: 'Agents ACP',
    noticeAcp: 'Agent ACP par défaut de cet espace de travail : {preset}',
    menuGlobal: 'Utiliser la valeur globale ({preset})',
    menuGlobalPlain: 'Valeur globale',
    menuUnavailable: 'Aucun preset d’agent disponible',
    noticeSaved: 'Les nouvelles sessions de cet espace de travail utilisent {preset}',
    noticeGlobal: 'Valeur par défaut de l’espace de travail effacée ; les nouvelles sessions utilisent la valeur globale',
    noticeFailed: 'Impossible d’enregistrer la valeur par défaut de l’espace de travail',
    noticeSyncFailed: 'Choix par défaut enregistré. Impossible de l’appliquer à la session vide.',
    retrySync: 'Réessayer la synchronisation',
    noticeSynced: 'Préréglage de la session vide mis à jour',
    noticeSyncSkipped: 'Synchronisation ignorée car la session ou le préréglage a changé',
  },
  pt: {
    menuTitle: 'Padrão',
    menuMode: 'Modo de nova sessão',
    modeLast: 'Último usado',
    noticeMode: 'Modo de nova sessão deste espaço de trabalho: {preset}',
    menuDsh: 'Predefinições do DSH',
    menuAcp: 'Agentes ACP',
    noticeAcp: 'Agente ACP padrão deste espaço de trabalho: {preset}',
    menuGlobal: 'Usar o padrão global ({preset})',
    menuGlobalPlain: 'Padrão global',
    menuUnavailable: 'Nenhum preset de agente disponível',
    noticeSaved: 'Novas sessões neste espaço de trabalho usam {preset}',
    noticeGlobal: 'Padrão do espaço de trabalho removido; novas sessões usam o global',
    noticeFailed: 'Não foi possível salvar o padrão do espaço de trabalho',
    noticeSyncFailed: 'Padrão salvo. Não foi possível aplicá-lo à sessão vazia.',
    retrySync: 'Tentar sincronizar novamente',
    noticeSynced: 'Predefinição da sessão vazia atualizada',
    noticeSyncSkipped: 'Sincronização ignorada porque a sessão ou a predefinição mudou',
  },
  ru: {
    menuTitle: 'По умолчанию',
    menuMode: 'Режим нового сеанса',
    modeLast: 'Последний использованный',
    noticeMode: 'Режим нового сеанса для рабочей области: {preset}',
    menuDsh: 'Предустановки DSH',
    menuAcp: 'Агенты ACP',
    noticeAcp: 'Агент ACP по умолчанию для рабочей области: {preset}',
    menuGlobal: 'Использовать глобальный ({preset})',
    menuGlobalPlain: 'Глобальный по умолчанию',
    menuUnavailable: 'Нет доступных предустановок агента',
    noticeSaved: 'Новые сеансы в этой рабочей области используют {preset}',
    noticeGlobal: 'Значение рабочей области сброшено; новые сеансы используют глобальное',
    noticeFailed: 'Не удалось сохранить значение рабочей области',
    noticeSyncFailed: 'Настройка по умолчанию сохранена. Не удалось применить её к пустому сеансу.',
    retrySync: 'Повторить синхронизацию',
    noticeSynced: 'Предустановка пустого сеанса обновлена',
    noticeSyncSkipped: 'Синхронизация пропущена, так как сеанс или предустановка изменились',
  },
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'dsh-workspace-default-preset': LabelKey
  }
}

const CONTRIBUTION = { package: TYPERT.package, descriptors: TYPERT.invocations }

/** The mounted `remote.workspaceAgentPresets` service. Internal shape, verified against 0.2.2-rc.5. */
interface WorkspaceAgentPresetsService {
  read(workspaceId: string): Promise<RemoteResult<WorkspaceAgentPresetValue>>
  write(workspaceId: string, field: PresetField, id: string | null): Promise<RemoteResult<WorkspaceAgentPresetValue>>
}

interface Choice { readonly id: string; readonly label: string }
interface AcpSession {
  getAgentRoster?(): {
    readonly profiles: readonly Choice[]
    readonly defaultProfileId?: string
    readonly defaultMode?: 'native' | 'acp' | 'last'
  }
}

interface WorkspaceDefaultChangeEvent {
  readonly workspaceId: string
  readonly field: PresetField
  readonly value: WorkspaceAgentPresetValue
}

const EMPTY_DEFAULTS: WorkspaceAgentPresetValue = {
  defaultMode: null,
  agentPreset: null,
  acpProfileId: null,
}

/**
 * Read a preset rejection code directly or from the Host `rpcError` on a
 * `SessionCreateError`. Unrelated creation failures must propagate.
 * @param error - thrown value.
 * @returns the Remote code, when present.
 */
const presetErrorCode = (error: unknown): string | undefined => {
  if (error === null || typeof error !== 'object') return undefined
  const direct: unknown = Reflect.get(error, 'code')
  if (typeof direct === 'string') return direct
  const rpc: unknown = Reflect.get(error, 'rpcError')
  const code: unknown = rpc !== null && typeof rpc === 'object' ? Reflect.get(rpc, 'code') : undefined
  return typeof code === 'string' ? code : undefined
}

/** One preset row of the roster Remote; the display fold reads only id and name. */
type PresetRow = AgentPresetRoster['presets'][number]

/** Services this module needs before `apply` runs. */
export const inject = [
  'locale', 'contextMenus', 'slots', 'remote', 'remote:agentPresets', 'sessions', 'workspaces',
] satisfies (keyof Context)[]

type PluginContext = Pick<Context, (typeof inject)[number] | 'effect' | 'get' | 'provide'>

/**
 * Inject the Workspace default into `sessions.create` and add the Workspace
 * menu. Registration and cleanup stay inside `ctx.effect`.
 */
export function apply(ctx: PluginContext): void {
  ctx.effect(() => ctx.locale.register(NS, LABELS), `${NS}: locale`)
  const t = ctx.locale.bind(NS)
  /** Display copy owned by ui-agent-preset; absent when that plugin is off. */
  const displayT = (() => {
    try { return ctx.locale.bind(DISPLAY_NAMESPACE) } catch { return undefined }
  })()
  ctx.effect(() => ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
    name: 'contextMenu.icon',
    key: ICON_KEY,
  }, PresetGlyph)), `${NS}: preset icon`)
  const warned = new Set<string>()
  const warnOnce = (topic: string, detail: unknown): void => {
    if (warned.has(topic)) return
    warned.add(topic)
    console.warn(`[${NS}] ${topic}:`, detail)
  }

  /** Read one injected Client service; `inject` guarantees it, and losing it must fail loudly. */
  const requireService = <T>(service: T | undefined, name: string): T => {
    if (service === undefined) throw new Error(`${NS}: ${name} is unavailable`)
    return service
  }

  let api: WorkspaceAgentPresetsService | undefined
  let mountFailure: unknown
  const mounting = ctx.remote.$mount(CONTRIBUTION).then(
    (dispose) => {
      api = ctx.get(REMOTE_KEY)
      if (api === undefined) warnOnce('namespace', 'mount finished without ' + REMOTE_KEY)
      return dispose
    },
    (error: unknown) => {
      mountFailure = error
      warnOnce('mount', error)
      return undefined
    },
  )
  ctx.effect(() => () => {
    mounting.then(dispose => dispose?.()).catch(() => undefined)
  }, `${NS}: remote contribution`)

  /** @returns the mounted namespace service. */
  const namespace = async (): Promise<WorkspaceAgentPresetsService | undefined> => {
    await mounting
    return api
  }

  const defaults = new Map<string, WorkspaceAgentPresetValue>()
  const changeListeners = new Set<(event: WorkspaceDefaultChangeEvent) => void>()
  ctx.effect(() => () => changeListeners.clear(), `${NS}: change listeners`)
  const defaultsOf = async (workspaceId: string, fresh = false) => {
    const cached = defaults.get(workspaceId)
    if (!fresh && cached) return cached
    const service = await namespace()
    if (service === undefined) return cached
    try {
      const result = await service.read(workspaceId)
      if (!result.ok) {
        warnOnce('read', result.error)
        return cached
      }
      defaults.set(workspaceId, result.value)
      return result.value
    } catch (error) {
      warnOnce('read', error)
      return cached
    }
  }
  ctx.provide('workspacePresetDefaults', {
    getAcpProfileId: async (workspaceId: string) => (await defaultsOf(workspaceId))?.acpProfileId ?? null,
    getDefaults: async (workspaceId: string) => (await defaultsOf(workspaceId)) ?? EMPTY_DEFAULTS,
    subscribe: (listener: (event: WorkspaceDefaultChangeEvent) => void) => {
      changeListeners.add(listener)
      return () => { changeListeners.delete(listener) }
    },
  })

  const workspaceIdOfPath = (cwd: unknown): string | undefined => {
    if (typeof cwd !== 'string') return undefined
    const items = ctx.get('workspaces')?.list.getSnapshot().items ?? []
    return items.find(item => item.path === cwd)?.workspaceId
  }

  const sessions = requireService(ctx.get('sessions' satisfies keyof PluginContext), 'sessions')
  const originalCreate = sessions.create
  type CreateOptions = NonNullable<Parameters<ISessions['create']>[0]>
  const patchedCreate = async (options: CreateOptions = {}) => {
    if (options.agentPreset !== undefined) return originalCreate.call(sessions, options)
    const workspaceId = options.workspaceId ?? workspaceIdOfPath(options.cwd)
    if (workspaceId === undefined) return originalCreate.call(sessions, options)
    const preset = (await defaultsOf(workspaceId))?.agentPreset ?? null
    if (preset === null) return originalCreate.call(sessions, options)
    try {
      return await originalCreate.call(sessions, { ...options, agentPreset: preset })
    } catch (error) {
      if (!PRESET_ERROR_CODES.has(presetErrorCode(error) ?? '')) throw error
      // The stored preset is stale: forget it and let the Host resolve its default.
      warnOnce('stale:' + workspaceId, error)
      defaults.delete(workspaceId)
      return originalCreate.call(sessions, options)
    }
  }
  sessions.create = patchedCreate
  ctx.effect(() => () => {
    if (sessions.create === patchedCreate) sessions.create = originalCreate
  }, `${NS}: sessions.create`)

  /**
   * Mirror the registry's `presetDisplayText` fold: shipped presets
   * publish no name and take the product dictionary, custom presets keep
   * the name they published, and an unavailable dictionary leaves the id.
   */
  const BUILT_IN_NAME_KEYS: Readonly<Partial<Record<string, Extract<BuiltInPresetCopyKey, `${string}Name`>>>> = {
    standard: 'presetStandardName',
    ptc: 'presetAgentName',
    minimal: 'presetMinimalName',
    chat: 'presetChatName',
  }
  const displayName = (preset: PresetRow | undefined): string | undefined => {
    if (preset === undefined) return undefined
    if (preset.name !== undefined) return preset.name
    const key = Object.hasOwn(BUILT_IN_NAME_KEYS, preset.id) ? BUILT_IN_NAME_KEYS[preset.id] : undefined
    const localized: string | undefined = key === undefined ? undefined : displayT?.(key)
    return localized === undefined || localized === key ? preset.id : localized
  }

  type Workspace = ContextMenuTargetMap['workspace']
  // A directory may belong to several workspaces. Capture the retained generation
  // when the menu opens and never redirect an old action to a replacement blank.
  const blankOf = (target: Workspace) => {
    const { items, archivedSessionIds } = ctx.workspaces.list.getSnapshot()
    const workspace = items.find(item => item.workspaceId === target.workspaceId)
    if (workspace?.path !== target.path) return undefined
    const { ids, byId } = sessions.list.getSnapshot()
    for (const id of ids) {
      const row = byId[id]
      if (!row?.blank || row.running || row.origin === 'subagent' || row.cwd !== target.path) continue
      if (!workspace.sessionIds.includes(id) || archivedSessionIds.includes(id)) continue
      const scope = sessions.scope(id)
      // A pending menu retry must not keep a released Agent context alive.
      if (scope) return { id, scope: new WeakRef(scope), preset: row.projectionValues?.agentPreset }
    }
    return undefined
  }

  interface PendingRetry {
    valid(presets: readonly PresetRow[]): boolean
    run(): Promise<void> | void
  }
  // A workspace has either an in-flight save/sync or one shared retry.
  const latest = new Map<string, symbol | PendingRetry>()
  ctx.effect(() => () => latest.clear(), `${NS}: pending syncs`)

  interface BlankSync {
    target: Workspace
    blank: NonNullable<ReturnType<typeof blankOf>>
    service: WorkspaceAgentPresetsService
    saved: string | null
    desired: string
    revision: symbol
    success: string
  }

  const syncBlank = async (request: BlankSync, retry = false): Promise<void> => {
    const { target, blank, service, saved, desired, revision, success } = request
    const { workspaceId } = target
    const current = () => latest.get(workspaceId) === revision
    const listed = (presets: readonly PresetRow[]) =>
      presets.some(item => item.id === desired && (saved !== null || item.isDefault))
    const eligible = () => {
      const row = blankOf(target)
      return row?.id === blank.id && row.scope.deref() === blank.scope.deref() && row.preset === blank.preset
        && defaults.get(workspaceId)?.agentPreset === saved
    }

    const attempt = async (): Promise<'synced' | 'skipped' | 'locked' | 'failed'> => {
      if (!eligible()) return 'skipped'
      try {
        // Retry must not trust the cache if another window changed the default.
        if (retry) {
          const result = await service.read(workspaceId)
          if (!result.ok) throw result.error
          if (!current()) return 'skipped'
          defaults.set(workspaceId, result.value)
          if (result.value.agentPreset !== saved) return 'skipped'
        }
        if (retry || saved === null) {
          const roster = await ctx.remote.agentPresets.list()
          if (!roster.ok) throw roster.error
          if (!listed(roster.value.presets)) return 'skipped'
        }
        if (!current() || !eligible()) return 'skipped'
        const result = await ctx.remote.agentPresets.select(blank.id, desired)
        if (!result.ok) throw result.error
        return 'synced'
      } catch (error) {
        if (presetErrorCode(error) === 'agent-preset/locked') return 'locked'
        warnOnce('sync-blank', error)
        return 'failed'
      }
    }

    const outcome = await attempt()
    if (!current()) return
    latest.delete(workspaceId)
    if (outcome === 'locked' || (outcome === 'failed' && !eligible())) {
      ctx.contextMenus.notify(t('noticeSyncFailed'), false)
    } else if (outcome === 'failed') {
      const pending: PendingRetry = {
        valid: presets => eligible() && listed(presets),
        run: () => {
          if (latest.get(workspaceId) !== pending) return
          latest.set(workspaceId, revision)
          return syncBlank(request, true)
        },
      }
      latest.set(workspaceId, pending)
      ctx.contextMenus.notify(t('noticeSyncFailed'), false, {
        label: t('retrySync'), failureLabel: t('noticeSyncFailed'), run: pending.run,
      })
    } else if (retry) {
      ctx.contextMenus.notify(t(outcome === 'synced' ? 'noticeSynced' : 'noticeSyncSkipped'), outcome === 'synced')
    } else {
      ctx.contextMenus.notify(success, true)
    }
  }

  const choices = (
    target: Workspace,
    field: PresetField,
    items: readonly Choice[],
    global: Choice | undefined,
    current: string | null,
    blank?: ReturnType<typeof blankOf>,
  ): MenuAction[] => {
    const native = field === 'agentPreset'
    const save = async (choice: Choice | null) => {
      const service = await namespace()
      if (service === undefined) throw new Error(t('menuUnavailable'))
      const id = choice?.id ?? null
      const revision = Symbol()
      if (native) latest.set(target.workspaceId, revision)
      try {
        const result = await service.write(target.workspaceId, field, id)
        if (!result.ok) throw new Error(result.error?.message ?? t('noticeFailed'))
        if (native && latest.get(target.workspaceId) !== revision) return
        defaults.set(target.workspaceId, result.value)
        for (const listener of [...changeListeners]) {
          listener({ workspaceId: target.workspaceId, field, value: result.value })
        }
      } catch (error) {
        if (latest.get(target.workspaceId) === revision) latest.delete(target.workspaceId)
        throw error
      }
      const preset = choice?.label ?? t('menuGlobalPlain')
      if (field === 'defaultMode') return ctx.contextMenus.notify(t('noticeMode', { preset }), true)
      if (!native) return ctx.contextMenus.notify(t('noticeAcp', { preset }), true)
      const success = choice ? t('noticeSaved', { preset }) : t('noticeGlobal')
      const desired = id ?? global?.id
      if (!blank || !desired) {
        latest.delete(target.workspaceId)
        return ctx.contextMenus.notify(success, true)
      }
      await syncBlank({ target, blank, service, saved: id, desired, revision, success })
    }
    const idPrefix = field === 'agentPreset' ? 'preset:' : field === 'defaultMode' ? 'mode:' : 'profile:'
    const globalId = field === 'agentPreset' ? 'global' : field === 'defaultMode' ? 'mode:global' : 'acp:global'
    return [{
      id: globalId,
      label: global ? t('menuGlobal', { preset: global.label }) : t('menuGlobalPlain'),
      icon: { key: ICON_KEY }, disabled: current === null,
      failureLabel: t('noticeFailed'), run: () => save(null),
    }, ...items.map((item, index) => ({
      id: idPrefix + item.id,
      label: item.label + (current === item.id ? ' ✓' : ''),
      icon: { key: ICON_KEY }, separatorBefore: index === 0,
      failureLabel: t('noticeFailed'), run: () => save(item),
    }))]
  }

  ctx.effect(() => ctx.contextMenus.register({
    id: 'workspace.agent-preset',
    target: 'workspace',
    order: MENU_ORDER,
    resolve: async (target, signal) => {
      const blank = blankOf(target)
      const unavailable = (reason: string | undefined): MenuAction[] => {
        if (reason !== undefined) warnOnce('unavailable', reason)
        return [{ id: 'unavailable', label: t('menuUnavailable'), disabled: true }]
      }
      const service = await namespace()
      if (service === undefined) {
        return unavailable(mountFailure instanceof Error ? mountFailure.message : String(mountFailure))
      }
      let presets: readonly PresetRow[]
      try {
        const roster = await ctx.remote.agentPresets.list()
        if (!roster.ok) {
          warnOnce('roster', roster.error)
          return unavailable(roster.error.message)
        }
        presets = roster.value.presets
        if (signal.aborted) return []
        await defaultsOf(target.workspaceId, true)
      } catch (error) {
        warnOnce('resolve', error)
        return unavailable(error instanceof Error ? error.message : String(error))
      }
      if (signal.aborted) return []
      const { defaultMode = null, agentPreset: current = null, acpProfileId = null } = defaults.get(target.workspaceId) ?? {}
      const items = presets.map(preset => ({ ...preset, label: displayName(preset) ?? preset.id }))
      const known = items.find(item => item.id === current)
      const global = items.find(item => item.isDefault)
      if (current !== null && known === undefined) {
        warnOnce('missing:' + target.workspaceId, `preset "${current}" is no longer declared`)
      }
      const currentName = known?.label ?? current ?? t('menuGlobalPlain')
      const native = choices(target, 'agentPreset', items, global, current, blank)
      const pending = latest.get(target.workspaceId)
      if (typeof pending === 'object') {
        if (pending.valid(presets)) {
          native.unshift({
            id: 'retry-sync', label: t('retrySync'), failureLabel: t('noticeSyncFailed'),
            icon: { key: ICON_KEY }, run: pending.run,
          })
        } else latest.delete(target.workspaceId)
      }
      const menu = { id: 'default', label: t('menuTitle'), icon: { key: ICON_KEY } }
      const acp = (ctx.get('acpActiveSession') as AcpSession | undefined)?.getAgentRoster?.()
      if (!acp?.profiles.length) return [{ ...menu, label: `${menu.label} · ${currentName}`, children: native }]

      // DSH renders one submenu level. Group mode, DSH presets, and ACP agents in that panel.
      const modeName = defaultMode === 'acp' ? t('menuAcp') : defaultMode === 'native' ? t('menuDsh') : t('menuGlobalPlain')
      const globalModeLabel = acp.defaultMode === 'acp'
        ? t('menuAcp')
        : acp.defaultMode === 'last'
          ? t('modeLast')
          : t('menuDsh')
      const modeChoices = choices(
        target,
        'defaultMode',
        [{ id: 'native', label: t('menuDsh') }, { id: 'acp', label: t('menuAcp') }],
        { id: acp.defaultMode ?? 'native', label: globalModeLabel },
        defaultMode,
      )
      const agent = acp.profiles.find(item => item.id === acpProfileId)
      const fallback = acp.profiles.find(item => item.id === acp.defaultProfileId) ?? acp.profiles[0]
      return [{ ...menu, children: [
        { id: 'mode', label: `${t('menuMode')} · ${modeName}`, disabled: true },
        ...modeChoices,
        { id: 'dsh', label: `${t('menuDsh')} · ${currentName}`, disabled: true, separatorBefore: true },
        ...native,
        { id: 'acp', label: `${t('menuAcp')} · ${agent?.label ?? t('menuGlobalPlain')}`, disabled: true, separatorBefore: true },
        ...choices(target, 'acpProfileId', acp.profiles, fallback, acpProfileId),
      ] }]
    },
  }), `${NS}: workspace menu`)
}
