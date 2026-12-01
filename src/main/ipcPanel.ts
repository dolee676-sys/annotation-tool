import type {
  AnswerDepth,
  DomainMode,
  FavoriteToggleResult,
  PanelMode
} from '../shared/types.ts'
import type { Locale } from '../shared/i18n.ts'
import type { IpcHandle } from './ipcTypes.ts'
import { normalizeAskPayload, normalizeSwitchModelPayload } from './ipcPayloads.ts'

export interface PanelIpcDeps {
  uiLocale: () => Locale
  openFromChip: (mode: PanelMode) => Promise<void>
  panelReady: () => boolean
  abortActive: () => void
  closePanel: () => void
  regenerate: () => boolean
  setDepth: (depth: AnswerDepth) => boolean
  setDomain: (domain: DomainMode) => boolean
  setFullDiagnosis: (enabled: boolean) => boolean
  setLightCheck: (enabled: boolean) => boolean
  ask: (question: string, files: string[], replaceLast: boolean) => Promise<boolean>
  toggleFavorite: () => FavoriteToggleResult
  setPinned: (pinned: boolean) => void
  switchModel: (providerId: string, model: string) => boolean
  openSettings: () => void
  previewProject: (payload?: { currentPath?: string; referencePath?: string }) => Promise<unknown>
}

export function registerPanelIpc(handle: IpcHandle, deps: PanelIpcDeps): void {
  handle('chip:locale', () => deps.uiLocale())
  handle('chip:click', async (_event, action: string) => {
    await deps.openFromChip(action === 'ask' ? 'ask' : 'annotate')
    return true
  })

  handle('panel:ready', () => deps.panelReady())

  handle('panel:close', () => {
    deps.abortActive()
    deps.closePanel()
    return true
  })

  handle('panel:regenerate', () => deps.regenerate())

  handle('panel:set-depth', (_event, depth: AnswerDepth) => deps.setDepth(depth))
  handle('panel:set-domain', (_event, domain: DomainMode) => deps.setDomain(domain))
  handle('panel:set-full-diagnosis', (_event, enabled: boolean) =>
    deps.setFullDiagnosis(enabled)
  )
  handle('panel:set-light-check', (_event, enabled: boolean) => deps.setLightCheck(enabled))

  handle(
    'panel:ask',
    async (
      _event,
      payload: string | { question?: string; files?: string[]; replaceLast?: boolean }
    ) => {
      const ask = normalizeAskPayload(payload)
      return deps.ask(ask.question, ask.files, ask.replaceLast)
    }
  )
  handle('panel:favorite', () => deps.toggleFavorite())

  handle('panel:pin', (_event, pinned: boolean) => {
    deps.setPinned(Boolean(pinned))
    return true
  })

  handle('panel:switch-model', (_event, payload: { providerId: string; model: string }) => {
    const next = normalizeSwitchModelPayload(payload)
    return deps.switchModel(next.providerId, next.model)
  })

  handle('panel:open-settings', () => {
    deps.openSettings()
    return true
  })

  handle(
    'project:preview',
    async (_event, payload?: { currentPath?: string; referencePath?: string }) =>
      deps.previewProject(payload)
  )
}
