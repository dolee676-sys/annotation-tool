import {
  BrowserWindow,
  Notification,
  app,
  clipboard,
  dialog,
  ipcMain,
  safeStorage,
  screen,
  shell
} from 'electron'
import { mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { chat, isLocalBaseUrl, listModels, type ChatResult } from './ai'
import { listInstalledApps } from './apps'
import { compressHistory } from './compress'
import {
  getForegroundWindowTitle,
  getSelectionContext,
  type SelectionContext
} from './context'
import { isIdeProgram, readIdeContext } from './ideContext'
import { buildProjectContext } from './projectContext'
import { FavoriteStore } from './favorites'
import { HISTORY_REWRITE_BATCH, HistoryStore } from './history'
import {
  buildCustomSystemPrompt,
  buildCustomUserMessage,
  buildSystemPrompt,
  buildUserMessage,
  markSelection
} from './prompt'
import { estimateCostCny, usageMultiplier } from '../shared/pricing'
import { isFreeModel } from '../shared/presets'
import { isChatModel } from '../shared/modelCatalog'
import { resolveAnswerLocale, resolveLocale, translate, type Locale } from '../shared/i18n'
import { SelectionService, isUsablePoint, toDipPoint, type Point, type RawSelection } from './selection'
import { isTrustedRendererUrl, rendererFileUrl } from './security'
import { SettingsStore } from './settings'
import { UpdateManager } from './updates'
import { UsageStore } from './usage'
import {
  abortActiveAnnotation,
  askPanelQuestion,
  generateFavoriteTitle,
  getActiveAnnotation,
  handleSelection,
  handleMouseDown,
  hideChip,
  initAnnotationFlow,
  openAnnotationFromChip,
  panelReady,
  regeneratePanel,
  setPanelDepth,
  setPanelDomain,
  setPanelFullDiagnosis,
  setPanelLightCheck,
  setPanelPinned,
  startAnnotation,
  switchPanelModel,
  togglePanelFavorite
} from './annotationFlow'
import { WindowManager } from './windows'
import type {
  AnswerDepth,
  AppEntry,
  AppState,
  DomainMode,
  FavoriteRecord,
  FavoriteToggleResult,
  HistoryCompressResult,
  PanelInit,
  PanelMode,
  PanelModelOption,
  ProviderPatch,
  SettingsPatch,
  TestProviderResult
} from '../shared/types'
import { HISTORY_KEEP_RECENT, HISTORY_LIMIT } from '../shared/types'

const isSelftest = process.argv.includes('--selftest')
// 预取更大的窗口，面板上切到增强档时可以直接用，不必重新读取源应用。

if (isSelftest) {
  const dir = join(app.getPath('temp'), 'zhujie-selftest')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  app.setPath('userData', dir)
}

const gotLock = isSelftest || app.requestSingleInstanceLock()
if (!gotLock) app.quit()

app.setAppUserModelId('local.zhujie.app')

let settings: SettingsStore
let usage: UsageStore
let history: HistoryStore
let favorites: FavoriteStore
let windows: WindowManager
let selection: SelectionService | null = null
let updater: UpdateManager

function uiLocale(): Locale {
  return resolveLocale(settings?.get().language ?? 'system', app.getLocale())
}

function mt(key: string, params?: Record<string, string | number>): string {
  return translate(uiLocale(), key, params)
}
let compressingHistory = false
const promptedUpdates = new Set<string>()

const DEMO_APPS: AppEntry[] = [
  {
    processName: 'chrome.exe',
    name: 'Google Chrome',
    running: true,
    installed: true,
    title: '示例文章 - Google Chrome'
  },
  {
    processName: 'msedge.exe',
    name: 'Microsoft Edge',
    running: true,
    installed: true,
    title: '文档 - Microsoft Edge'
  },
  {
    processName: 'WINWORD.EXE',
    name: 'Microsoft Word',
    running: false,
    installed: true
  },
  { processName: 'notepad.exe', name: '记事本', running: false, installed: true },
  { processName: 'WeChat.exe', name: '微信', running: false, installed: true },
  { processName: 'Code.exe', name: 'Visual Studio Code', running: false, installed: true }
]

function state(): AppState {
  return {
    settings: settings.getView(),
    providers: settings.getProvidersView(),
    locale: uiLocale(),
    hookStatus: selection?.status ?? 'stopped',
    hookError: selection?.error,
    version: app.getVersion(),
    platform: process.platform,
    dataDir: app.getPath('userData'),
    update: updater ? updater.getStatus() : { phase: 'idle', currentVersion: app.getVersion() }
  }
}

function broadcastState(): void {
  windows.broadcast('state:changed', state())
}

function promptUpdateDownload(latest: string): void {
  if (promptedUpdates.has(latest)) return
  promptedUpdates.add(latest)
  const settingsWindow = windows.settings
  const visible = Boolean(settingsWindow && !settingsWindow.isDestroyed() && settingsWindow.isVisible())
  if (!visible) {
    if (Notification.isSupported()) {
      const note = new Notification({
        title: mt('发现新版本 v{version}', { version: latest }),
        body: mt('点此打开设置，下载并安装更新。')
      })
      note.on('click', () => windows.openSettings())
      note.show()
    }
    return
  }

  const options: Electron.MessageBoxOptions = {
    type: 'info',
    title: mt('发现新版本'),
    message: mt('发现新版本 v{version}', { version: latest }),
    detail: mt('是否现在下载？下载完成后需要重启安装，配置和历史会保留。'),
    buttons: [mt('下载更新'), mt('稍后')],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  }
  void dialog.showMessageBox(settingsWindow!, options).then((result) => {
    if (result.response === 0) void updater.download()
  })
}

function setEnabled(enabled: boolean): void {
  settings.update({ enabled })
  applySideEffects({ enabled })
  broadcastState()
}

function applySideEffects(patch: SettingsPatch): void {
  if (patch.enabled === false) {
    hideChip()
    selection?.stop()
  } else if (patch.enabled === true) {
    selection?.start()
  }
  if (typeof patch.launchAtLogin === 'boolean') {
    if (!app.isPackaged) {
      console.warn('[settings] 开发模式不注册开机启动，打包版才写入系统启动项')
      return
    }
    app.setLoginItemSettings({
      openAtLogin: patch.launchAtLogin,
      path: process.execPath,
      args: ['--hidden']
    })
  }
}

function assertTrustedSender(event: Electron.IpcMainInvokeEvent): void {
  const url = event.senderFrame?.url ?? ''
  const trusted = isTrustedRendererUrl(
    url,
    rendererFileUrl(join(__dirname, '../renderer/index.html')),
    process.env['ELECTRON_RENDERER_URL']
  )
  if (!trusted) throw new Error('拒绝来自不可信页面的请求')
}

function handle(
  channel: string,
  listener: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown
): void {
  ipcMain.handle(channel, (event, ...args) => {
    assertTrustedSender(event)
    return listener(event, ...args)
  })
}

function ensureSettingsSaved(): void {
  if (!settings.flush()) {
    throw new Error(
      mt('设置已在本次运行中生效，但写入磁盘失败：{error}', {
        error: settings.getLastWriteError() ?? mt('未知错误')
      })
    )
  }
}

function registerIpc(): void {
  handle('state:get', () => state())

  handle('apps:list', (_event, force?: boolean) => {
    if (isSelftest && process.env.ZHUJIE_DEMO_APPS === '1') return DEMO_APPS
    return listInstalledApps(Boolean(force))
  })

  handle('settings:update', (_event, patch: SettingsPatch) => {
    settings.update(patch ?? {})
    applySideEffects(patch ?? {})
    broadcastState()
    ensureSettingsSaved()
    return state()
  })

  handle('provider:save', (_event, patch: ProviderPatch) => {
    if (!patch || !patch.baseUrl?.trim()) throw new Error(mt('Base URL 不能为空'))
    if (!/^https?:\/\//i.test(patch.baseUrl.trim())) {
      throw new Error(mt('Base URL 必须以 http:// 或 https:// 开头'))
    }
    if (patch.kind !== 'ollama' && patch.kind !== 'openai') {
      throw new Error(mt('不支持的协议类型'))
    }
    settings.saveProvider(patch)
    broadcastState()
    ensureSettingsSaved()
    return state()
  })

  handle('provider:remove', (_event, id: string) => {
    settings.removeProvider(String(id))
    broadcastState()
    ensureSettingsSaved()
    return state()
  })

  handle('provider:test', async (_event, id: string): Promise<TestProviderResult> => {
    const provider = settings.getProvider(String(id))
    if (!provider) return { ok: false, models: [], error: mt('模型服务不存在') }
    if (settings.get().localOnly && !isLocalBaseUrl(provider.baseUrl)) {
      return { ok: false, models: [], error: mt('已开启「仅本机」模式，已阻止非本机地址') }
    }
    try {
      const models = await listModels(provider, settings.apiKey(provider.id))
      settings.setModels(provider.id, models)
      const sorted = settings.getProvider(provider.id)?.models ?? models
      if (sorted.length > 0 && !settings.get().defaultModel) {
        settings.update({ defaultProviderId: provider.id, defaultModel: sorted[0] })
      }
      broadcastState()
      if (!settings.flush()) {
        return {
          ok: false,
          models,
          error: mt('连接成功，但模型列表写入磁盘失败：{error}', {
            error: settings.getLastWriteError() ?? mt('未知错误')
          })
        }
      }
      return { ok: true, models }
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error)
      const message = /fetch failed|ECONNREFUSED|ENOTFOUND|Failed to fetch/i.test(raw)
        ? mt('连不上 {name}。请确认它已经启动，然后再试一次。', { name: provider.name })
        : /401|unauthorized|invalid.*key|api key/i.test(raw)
          ? mt('API Key 不正确或没有权限（401）。请重新复制一次 Key。')
          : raw
      return { ok: false, models: [], error: message }
    }
  })

  handle('usage:get', () => {
    if (usage.loadFailed()) throw new Error(mt('用量记录读取失败，请检查文件权限或磁盘空间。'))
    return usage.summary()
  })
  handle('usage:clear', () => {
    usage.clear()
    return usage.summary()
  })

  handle('history:list', () => {
    if (history.loadFailed()) throw new Error(mt('历史记录读取失败，请检查文件权限或磁盘空间。'))
    return history.list(HISTORY_LIMIT)
  })
  handle('history:summaries', () => {
    if (history.loadFailed()) throw new Error(mt('历史记录读取失败，请检查文件权限或磁盘空间。'))
    return history.listSummaries()
  })
  handle('history:delete', (_event, id: string) => {
    if (!history.remove(String(id))) {
      throw new Error(mt('删除历史记录写入磁盘失败，请检查磁盘空间后重试。'))
    }
    return history.list(HISTORY_LIMIT)
  })
  handle('history:clear', () => {
    if (!history.clear()) {
      throw new Error(mt('清空历史记录写入磁盘失败，请检查磁盘空间后重试。'))
    }
    return history.list(HISTORY_LIMIT)
  })
  handle('favorites:list', () => {
    if (favorites.loadFailed()) throw new Error(mt('收藏读取失败，请检查文件权限或磁盘空间。'))
    return favorites.list()
  })
  handle('favorites:delete', (_event, id: string) => {
    if (!favorites.remove(String(id))) {
      throw new Error(mt('删除收藏写入磁盘失败，请检查磁盘空间后重试。'))
    }
    return favorites.list()
  })
  handle('favorites:clear', () => {
    if (!favorites.clear()) {
      throw new Error(mt('清空收藏写入磁盘失败，请检查磁盘空间后重试。'))
    }
    return favorites.list()
  })
  handle('favorites:toggle-history', (_event, id: string): FavoriteToggleResult => {
    const record = history.get(String(id))
    if (!record) return { ok: false, favorited: false, error: mt('这条历史记录不存在。') }
    const existing = favorites.findByTurnId(record.id)
    if (existing) {
      if (!favorites.remove(existing.id)) {
        return { ok: false, favorited: true, id: existing.id, error: mt('收藏写入磁盘失败，请检查磁盘空间。') }
      }
      windows.settings?.webContents.send('favorites:changed')
      return { ok: true, favorited: false, id: existing.id }
    }

    const item: FavoriteRecord = {
      id: favorites.newId(),
      turnId: record.id,
      ts: Date.now(),
      mode: record.mode,
      programName: record.programName,
      providerName: record.providerName,
      model: record.model,
      text: record.text,
      question: record.question,
      answer: record.answer,
      contextChars: record.contextChars,
      depth: record.depth,
      domain: record.domain,
      totalTokens: record.totalTokens,
      cost: record.cost
    }
    if (!favorites.add(item)) {
      return { ok: false, favorited: false, error: mt('收藏写入磁盘失败，请检查磁盘空间。') }
    }
    void generateFavoriteTitle(item)
    windows.settings?.webContents.send('favorites:changed')
    return { ok: true, favorited: true, id: item.id }
  })
  handle('hook:restart', () => {
    selection?.restart()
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
  handle('history:compress', async (): Promise<HistoryCompressResult> => {
    const kept = history.list(HISTORY_LIMIT).length
    if (compressingHistory) {
      return {
        ok: false,
        error: mt('正在压缩历史记录，请等这次完成后再试。'),
        compressed: 0,
        kept
      }
    }
    if (kept < HISTORY_LIMIT) {
      return {
        ok: false,
        error: mt('历史记录达到 {count} 条后才能压缩。', { count: HISTORY_LIMIT }),
        compressed: 0,
        kept
      }
    }
    const s = settings.get()
    const provider = settings.getProvider(s.defaultProviderId)
    const model = s.defaultModel || provider?.models[0] || ''
    if (!provider) {
      return {
        ok: false,
        error: mt('没有可用的模型服务，请先去「模型服务」配置。'),
        compressed: 0,
        kept
      }
    }
    if (!model) {
      return {
        ok: false,
        error: mt('还没有选择模型，请先去「模型服务」选择模型。'),
        compressed: 0,
        kept
      }
    }
    if (s.localOnly && !isLocalBaseUrl(provider.baseUrl)) {
      return {
        ok: false,
        error: mt('已开启「仅本机」模式，当前模型不是本机地址，压缩请求已被阻止。'),
        compressed: 0,
        kept
      }
    }

    compressingHistory = true
    const startedAt = Date.now()
    try {
      const result = await compressHistory({
        history,
        usage,
        provider,
        apiKey: settings.apiKey(provider.id),
        model,
        onProgress: (progress) => {
          const message = progress.message
            .replace(/^第 (\d+)\/(\d+) 批$/, (_, done, total) =>
              mt('第 {done}/{total} 批', { done, total })
            )
            .replace(/^已整理 (\d+)\/(\d+) 条$/, (_, done, total) =>
              mt('已整理 {done}/{total} 条', { done, total })
            )
          windows.settings?.webContents.send('history:compress-progress', {
            ...progress,
            message: mt(message)
          })
        }
      })
      windows.settings?.webContents.send('history:changed')
      windows.settings?.webContents.send('usage:changed')
      return { ok: true, compressed: result.compressed, kept: result.kept, summary: result.summary }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      usage.add({
        id: usage.newId(),
        ts: Date.now(),
        programName: mt('历史记录压缩'),
        providerId: provider.id,
        providerName: provider.name,
        model,
        chars: 0,
        contextChars: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimated: false,
        cost: 0,
        latencyMs: Date.now() - startedAt,
        ok: false,
        error: message
      })
      windows.settings?.webContents.send('usage:changed')
      return { ok: false, error: message, compressed: 0, kept }
    } finally {
      compressingHistory = false
    }
  })

  handle('clipboard:write', (_event, text: string) => {
    clipboard.writeText(String(text ?? ''))
    return true
  })

  handle('chip:locale', () => uiLocale())
  handle('chip:click', async (_event, action: string) => {
    await openAnnotationFromChip(action === 'ask' ? 'ask' : 'annotate')
    return true
  })

  handle('panel:ready', () => panelReady())

  handle('panel:close', () => {
    abortActiveAnnotation()
    windows.closePanel()
    return true
  })

  handle('panel:regenerate', () => regeneratePanel())

  handle('panel:set-depth', (_event, depth: AnswerDepth) => setPanelDepth(depth))
  handle('panel:set-domain', (_event, domain: DomainMode) => setPanelDomain(domain))
  handle('panel:set-full-diagnosis', (_event, enabled: boolean) =>
    setPanelFullDiagnosis(enabled)
  )
  handle('panel:set-light-check', (_event, enabled: boolean) =>
    setPanelLightCheck(enabled)
  )

  handle('panel:ask', async (_event, payload: string | { question?: string; files?: string[]; replaceLast?: boolean }) => {
    if (typeof payload === 'string') return askPanelQuestion(payload)
    return askPanelQuestion(
      String(payload?.question ?? ''),
      Array.isArray(payload?.files)
        ? payload.files.filter((item): item is string => typeof item === 'string')
        : [],
      payload?.replaceLast === true
    )
  })
  handle('panel:favorite', () => togglePanelFavorite())

  handle('panel:pin', (_event, pinned: boolean) => {
    setPanelPinned(Boolean(pinned))
    return true
  })

  handle('panel:switch-model', (_event, payload: { providerId: string; model: string }) =>
    switchPanelModel(String(payload?.providerId ?? ''), String(payload?.model ?? ''))
  )

  handle('panel:open-settings', () => {
    windows.openSettings()
    return true
  })

  handle('project:pick-folder', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
    return result.canceled ? '' : (result.filePaths[0] ?? '')
  })

  handle('project:preview', async (_event, payload?: { currentPath?: string; referencePath?: string }) => {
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
  })

  handle('window:minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
    return true
  })

  handle('window:hide', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.hide()
    return true
  })

  handle('window:quit', () => {
    windows?.markQuitting()
    app.quit()
    return true
  })
}

function startServices(): void {
  try {
    app.setAccessibilitySupportEnabled(true)
  } catch {
    /* not supported on this platform */
  }
  settings = new SettingsStore(app.getPath('userData'), {
    encrypt: (key) =>
      safeStorage.isEncryptionAvailable()
        ? `enc:${safeStorage.encryptString(key).toString('base64')}`
        : `plain:${Buffer.from(key, 'utf8').toString('base64')}`,
    decrypt: (value) => {
      if (value.startsWith('enc:')) {
        return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'))
      }
      if (value.startsWith('plain:')) {
        return Buffer.from(value.slice(6), 'base64').toString('utf8')
      }
      return ''
    }
  })
  usage = new UsageStore(app.getPath('userData'))
  history = new HistoryStore(app.getPath('userData'))
  favorites = new FavoriteStore(app.getPath('userData'))
  if (app.isPackaged && settings.get().launchAtLogin) {
    app.setLoginItemSettings({
      openAtLogin: true,
      path: process.execPath,
      args: ['--hidden']
    })
  }
  windows = new WindowManager(
    (enabled) => setEnabled(enabled),
    () => settings.get().enabled,
    () => uiLocale()
  )
  windows.createChip()
  windows.createTray()
  updater = new UpdateManager({
    currentVersion: app.getVersion(),
    onStatus: () => broadcastState(),
    onProgress: (progress, message) =>
      windows.settings?.webContents.send('update:progress', { progress, message }),
    onBeforeInstall: () => {
      windows.markQuitting()
      setTimeout(() => app.quit(), 700)
    },
    shouldAutoDownload: () => settings.get().autoDownloadUpdates,
    onAvailable: (latest) => promptUpdateDownload(latest),
    getLocale: () => uiLocale()
  })
  const applyResult = updater.readApplyResult()
  if (applyResult) updater.reportApplyResult(applyResult)

  selection = new SelectionService({
    onSelection: handleSelection,
    onMouseDown: handleMouseDown,
    onWheel: () => hideChip(),
    onEscape: () => {
      hideChip()
      // 面板聚焦时交给渲染层处理，避免打断输入法的候选词取消
      const panel = windows.panel
      if (panel && !panel.isDestroyed() && panel.isFocused()) return
      abortActiveAnnotation()
      windows.closePanel()
    },
    onStatus: () => broadcastState()
  })
  if (settings.get().enabled) selection.start()

  initAnnotationFlow({ settings, usage, history, favorites, windows, uiLocale, broadcastState })
  registerIpc()
}

app.on('second-instance', () => {
  windows?.openSettings()
})

app.on('window-all-closed', () => {
  // Tray app: keep running until the user explicitly quits.
})

app.on('before-quit', () => {
  windows?.markQuitting()
  selection?.stop()
  settings?.flush()
})

app.whenReady().then(() => {
  if (!gotLock) return
  startServices()
  if (isSelftest) {
    void import('./selftest').then(({ runSelfTest }) =>
      runSelfTest({
        windows,
        settings,
        usage,
        history,
        favorites,
        stopSelection: () => selection?.stop(),
        hookStatus: () => selection?.status ?? 'stopped',
        state
      })
    )
  } else {
    const explicitSettings = process.argv.includes('--show-settings')
    const needsSetup = !settings.get().defaultModel
    const autoOpen = !process.argv.includes('--hidden') && needsSetup
    if (explicitSettings || autoOpen) windows.openSettings()
    setTimeout(() => void refreshLocalModels(), 800)
    if (settings.get().checkUpdatesOnStartup && updater.getStatus().phase !== 'error') {
      setTimeout(() => void updater.check(), 6000)
    }
  }
})

async function refreshLocalModels(): Promise<void> {
  let changed = false
  for (const provider of settings.get().providers) {
    if (provider.models.length > 0) continue
    if (!isLocalBaseUrl(provider.baseUrl)) continue
    try {
      const models = await listModels(provider, settings.apiKey(provider.id), 2500)
      if (models.length > 0) {
        settings.setModels(provider.id, models)
        if (!settings.get().defaultModel) {
          settings.update({ defaultProviderId: provider.id, defaultModel: models[0] })
        }
        changed = true
      }
    } catch {
      /* local service not running yet */
    }
  }
  if (changed) broadcastState()
}
