import { clipboard, shell } from 'electron'
import { buildProjectContext } from './projectContext.ts'
import type { HistoryStore } from './history.ts'
import type { FavoriteStore } from './favorites.ts'
import type { UsageStore } from './usage.ts'
import type { SettingsStore } from './settings.ts'
import type { WindowManager } from './windows.ts'
import type { UpdateManager } from './updates.ts'
import type { IpcHandle } from './ipcTypes.ts'
import type { AppEntry, AppState, SettingsPatch } from '../shared/types.ts'
import type { Locale } from '../shared/i18n.ts'
import { registerDataIpc } from './ipcData.ts'
import { registerProviderIpc } from './ipcProviders.ts'
import { registerPanelIpc } from './ipcPanel.ts'
import { registerWindowIpc } from './ipcWindow.ts'
import {
  abortActiveAnnotation,
  askPanelQuestion,
  openAnnotationFromChip,
  panelReady,
  regeneratePanel,
  setPanelDepth,
  setPanelDomain,
  setPanelFullDiagnosis,
  setPanelLightCheck,
  setPanelPinned,
  switchPanelModel,
  togglePanelFavorite
} from './annotationFlow.ts'

export interface AppIpcDeps {
  settings: SettingsStore
  usage: UsageStore
  history: HistoryStore
  favorites: FavoriteStore
  windows: WindowManager
  updater: UpdateManager
  uiLocale: () => Locale
  mt: (key: string, params?: Record<string, string | number>) => string
  state: () => AppState
  broadcastState: () => void
  applySideEffects: (patch: SettingsPatch) => void
  ensureSettingsSaved: () => void
  getHookStatus: () => string
  restartSelection: () => void
  listApps: (force: boolean) => AppEntry[] | Promise<AppEntry[]>
  quit: () => void
}

export function registerAppIpc(handle: IpcHandle, deps: AppIpcDeps): void {
  const {
    settings,
    usage,
    history,
    favorites,
    windows,
    updater,
    uiLocale,
    mt,
    state,
    broadcastState
  } = deps

  handle('state:get', () => state())

  registerProviderIpc(handle, {
    settings,
    getState: state,
    broadcast: broadcastState,
    applySideEffects: deps.applySideEffects,
    ensureSaved: deps.ensureSettingsSaved,
    mt,
    listApps: deps.listApps
  })

  registerDataIpc(handle, {
    history,
    favorites,
    usage,
    settings,
    mt,
    notifySettings: (channel, payload) => windows.settings?.webContents.send(channel, payload)
  })

  handle('hook:restart', () => {
    deps.restartSelection()
    broadcastState()
    return state()
  })
  handle('updates:check', () => updater.check())
  handle('updates:download', () => updater.download())
  handle('updates:install', () => updater.install())
  handle('updates:open', async () => {
    const url =
      updater.getStatus().releaseUrl ??
      'https://github.com/dolee676-sys/annotation-tool/releases'
    await shell.openExternal(url)
    return true
  })
  handle('clipboard:write', (_event, text: string) => {
    clipboard.writeText(String(text ?? ''))
    return true
  })

  registerPanelIpc(handle, {
    uiLocale,
    openFromChip: openAnnotationFromChip,
    panelReady,
    abortActive: abortActiveAnnotation,
    closePanel: () => windows.closePanel(),
    regenerate: regeneratePanel,
    setDepth: setPanelDepth,
    setDomain: setPanelDomain,
    setFullDiagnosis: setPanelFullDiagnosis,
    setLightCheck: setPanelLightCheck,
    ask: (question, files, replaceLast) => askPanelQuestion(question, files, replaceLast),
    toggleFavorite: togglePanelFavorite,
    setPinned: setPanelPinned,
    switchModel: switchPanelModel,
    openSettings: () => windows.openSettings(),
    previewProject: async (payload) => {
      const s = settings.get()
      const { info } = await buildProjectContext({
        currentPath: payload?.currentPath ?? s.currentProjectPath,
        referencePath: payload?.referencePath ?? s.referenceProjectPath,
        include: s.projectInclude,
        mode: s.projectMode,
        question: '',
        selection: ''
      })
      return info
    }
  })
  registerWindowIpc(handle, deps.quit)
}
