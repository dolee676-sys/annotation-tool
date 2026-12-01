/**
 * 主进程启动装配。
 *
 * 为什么要把 `index.ts` 的整段逻辑搬到这里：`index.ts` 是 Electron 入口，
 * 模块一被 import 就会 `requestSingleInstanceLock()`、`setAppUserModelId()`、
 * 注册 `app.on(...)`，所以它永远无法在单测里加载 —— 而它恰好装着全部装配线：
 * 谁先建、回调怎么接、退出时清什么。这些接错了应用照样能编译、能过单测，
 * 只在真实运行时表现为「托盘勾选对不上」「关掉划词还在弹」。
 *
 * 所以这里采用「依赖全注入」：electron 的 app/session/ipcMain 以及所有 Store、
 * 服务的构造器都由调用方传入。`index.ts` 只剩一行 `createApp({...真实依赖}).run()`。
 *
 * 搬运原则：逐行对照原 `index.ts`，除把模块级变量改成闭包、把外部依赖改成参数外，
 * **逻辑与执行顺序零改动**。任何顺序变化都可能在启动阶段产生竞态。
 */

/** 这里只写用到的字段，避免把整个 Electron 类型面拖进来。 */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { AppState, ProviderView, SettingsView } from '../shared/types.ts'
import type { StoredSettings } from './settings.ts'
import type { Locale } from '../shared/i18n.ts'
import { buildAppState } from './appLogic.ts'

export interface AppLike {
  getPath(name: string): string
  getVersion(): string
  getLocale(): string
  readonly isPackaged: boolean
  setAppUserModelId(id: string): void
  setPath(name: string, path: string): void
  setLoginItemSettings(settings: { openAtLogin: boolean; path: string; args: string[] }): void
  setAccessibilitySupportEnabled(enabled: boolean): void
  requestSingleInstanceLock(): boolean
  quit(): void
  on(event: string, listener: (...args: never[]) => void): void
  whenReady(): Promise<void>
}

export interface SessionLike {
  defaultSession: {
    setPermissionRequestHandler(
      handler: (contents: unknown, permission: string, callback: (granted: boolean) => void) => void
    ): void
    setPermissionCheckHandler(handler: () => boolean): void
  }
}

export interface IpcMainLike {
  handle(channel: string, listener: (event: IpcInvokeEvent, ...args: never[]) => unknown): void
}

export interface IpcInvokeEvent {
  senderFrame?: { url?: string } | null
}

export interface DialogLike {
  showMessageBox(
    window: unknown,
    options: Record<string, unknown>
  ): Promise<{ response: number }>
}

export interface NotificationLike {
  new (options: { title: string; body: string }): {
    on(event: string, listener: () => void): void
    show(): void
  }
  isSupported(): boolean
}

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

/** Store 与服务：只声明装配时用到的成员，具体实现见各自的模块。 */
export interface SettingsStoreLike {
  get(): StoredSettings
  update(patch: Record<string, unknown>): void
  flush(): boolean
  getLastWriteError(): string | undefined
  getView(): SettingsView
  getProvidersView(): ProviderView[]
  apiKey(providerId: string): string
  setModels(providerId: string, models: string[]): void
}

export interface ModelProviderLike {
  id: string
  baseUrl: string
  models: string[]
}

export interface StoreLike {
  clear?: () => void
}

export interface WindowManagerLike {
  chip: unknown
  panel: { isDestroyed(): boolean; isFocused(): boolean } | null
  settings: { isDestroyed(): boolean; isVisible(): boolean; webContents: { send(...a: unknown[]): void } } | null
  createChip(): void
  createTray(): void
  broadcast(channel: string, payload?: unknown): void
  openSettings(): void
  closePanel(): void
  markQuitting(): void
}

export interface UpdaterLike {
  getStatus(): { phase: string; releaseUrl?: string }
  readApplyResult(): { ok: boolean; message?: string } | null
  reportApplyResult(result: { ok: boolean; message?: string }): void
  check(): Promise<unknown>
  download(): Promise<unknown>
}

export interface SelectionLike {
  status: string
  error?: string
  start(): void
  stop(): void
  restart(): void
}

/** 装配所需的全部外部依赖。测试里逐项替换成假实现。 */
export interface AppBootstrapDeps {
  app: AppLike
  session: SessionLike
  ipcMain: IpcMainLike
  dialog: DialogLike
  notification: NotificationLike
  safeStorage: SafeStorageLike

  argv: string[]
  env: Record<string, string | undefined>
  platform: string
  execPath: string
  /** 等价于原文件里的 `__dirname`，用来定位 renderer/index.html。 */
  execDir: string

  createSettingsStore(path: string, crypto: { encrypt(k: string): string; decrypt(v: string): string }): SettingsStoreLike
  createUsageStore(path: string): StoreLike
  createHistoryStore(path: string): StoreLike
  createFavoriteStore(path: string): StoreLike
  createWindowManager(
    onEnableToggle: (enabled: boolean) => void,
    isEnabled: () => boolean,
    getLocale: () => Locale
  ): WindowManagerLike
  createUpdater(options: Record<string, unknown>): UpdaterLike
  createSelection(options: Record<string, unknown>): SelectionLike

  configureLogger(dir: string): void
  registerAppIpc(handle: HandleLike, deps: unknown): void
  initAnnotationFlow(deps: unknown): void
  handleSelection: unknown
  handleMouseDown: unknown
  hideChip(): void
  abortActiveAnnotation(): void
  listInstalledApps(force: boolean): Promise<AppEntryLike[]> | AppEntryLike[]
  listModels(provider: ModelProviderLike, apiKey: string, timeout: number): Promise<string[]>
  isLocalBaseUrl(url: string): boolean
  resolveLocale(language: string, appLocale: string): Locale
  translate(locale: Locale, key: string, params?: Record<string, string | number>): string
  rendererFileUrl(indexPath: string): string
  isTrustedRendererUrl(url: string, appFileUrl: string, devUrl?: string): boolean

  /**
   * 服务装配完成后回调一次（startServices 末尾）。
   * 用于自测：它需要一个已经建好的实例集合，而这套逻辑依赖真实 Electron 窗口，
   * 不属于装配本身，所以由 index.ts 侧注入而不是写在这里。
   */
  onServicesReady?(instance: AppInstance): void
}

export type HandleLike = (
  channel: string,
  listener: (event: IpcInvokeEvent, ...args: never[]) => unknown
) => void

export interface AppEntryLike {
  processName: string
  name: string
  running: boolean
  installed: boolean
  title?: string
}

/** createApp 暴露给 index.ts 与测试的接口。 */
export interface AppInstance {
  /** 注册应用级事件并等待 ready，等价于原文件末尾那一整段。 */
  run(): void
  /** 供测试直接驱动；run() 内部也会调用。 */
  startServices(): void
  state(): AppState
  broadcastState(): void
  getSelection(): SelectionLike | null
  getUpdater(): UpdaterLike | null
  getWindows(): WindowManagerLike | null
  getSettings(): SettingsStoreLike | null
  getUsage(): StoreLike | null
  getHistory(): StoreLike | null
  getFavorites(): StoreLike | null
}

/** 自测用的假应用列表（仅 `--selftest` + ZHUJIE_DEMO_APPS=1 时生效）。 */
const DEMO_APPS: AppEntryLike[] = [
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
  { processName: 'WINWORD.EXE', name: 'Microsoft Word', running: false, installed: true },
  { processName: 'notepad.exe', name: '记事本', running: false, installed: true },
  { processName: 'WeChat.exe', name: '微信', running: false, installed: true },
  { processName: 'Code.exe', name: 'Visual Studio Code', running: false, installed: true }
]

export function createApp(deps: AppBootstrapDeps): AppInstance {
  const { app, argv, env } = deps
  const isSelftest = argv.includes('--selftest')

  let settings: SettingsStoreLike | null = null
  let usage: StoreLike | null = null
  let history: StoreLike | null = null
  let favorites: StoreLike | null = null
  let windows: WindowManagerLike | null = null
  let selection: SelectionLike | null = null
  let updater: UpdaterLike | null = null
  const promptedUpdates = new Set<string>()

  function uiLocale(): Locale {
    return deps.resolveLocale(settings?.get().language ?? 'system', app.getLocale())
  }

  function mt(key: string, params?: Record<string, string | number>): string {
    return deps.translate(uiLocale(), key, params)
  }

  function state(): AppState {
    return buildAppState({
      settings: {
        getView: () => settings?.getView() as SettingsView,
        getProvidersView: () => settings?.getProvidersView() ?? []
      },
      locale: uiLocale(),
      hookStatus: (selection?.status ?? 'stopped') as AppState['hookStatus'],
      hookError: selection?.error,
      version: app.getVersion(),
      platform: deps.platform,
      dataDir: app.getPath('userData'),
      update: updater ? (updater.getStatus() as AppState['update']) : undefined
    })
  }

  function broadcastState(): void {
    windows?.broadcast('state:changed', state())
  }

  function promptUpdateDownload(latest: string): void {
    if (promptedUpdates.has(latest)) return
    promptedUpdates.add(latest)
    const settingsWindow = windows?.settings ?? null
    const visible = Boolean(
      settingsWindow && !settingsWindow.isDestroyed() && settingsWindow.isVisible()
    )
    if (!visible) {
      if (deps.notification.isSupported()) {
        const note = new deps.notification({
          title: mt('发现新版本 v{version}', { version: latest }),
          body: mt('点此打开设置，下载并安装更新。')
        })
        note.on('click', () => windows?.openSettings())
        note.show()
      }
      return
    }

    const options: Record<string, unknown> = {
      type: 'info',
      title: mt('发现新版本'),
      message: mt('发现新版本 v{version}', { version: latest }),
      detail: mt('是否现在下载？下载完成后需要重启安装，配置和历史会保留。'),
      buttons: [mt('下载更新'), mt('稍后')],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    }
    void deps.dialog.showMessageBox(settingsWindow, options).then((result) => {
      if (result.response === 0) void updater?.download()
    })
  }

  function setEnabled(enabled: boolean): void {
    settings?.update({ enabled })
    applySideEffects({ enabled })
    broadcastState()
  }

  function applySideEffects(patch: { enabled?: boolean; launchAtLogin?: boolean }): void {
    if (patch.enabled === false) {
      deps.hideChip()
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
        path: deps.execPath,
        args: ['--hidden']
      })
    }
  }

  function assertTrustedSender(event: IpcInvokeEvent): void {
    const url = event.senderFrame?.url ?? ''
    const trusted = deps.isTrustedRendererUrl(
      url,
      deps.rendererFileUrl(join(deps.execDir, '../renderer/index.html')),
      env['ELECTRON_RENDERER_URL']
    )
    if (!trusted) throw new Error('拒绝来自不可信页面的请求')
  }

  const handle: HandleLike = (channel, listener) => {
    deps.ipcMain.handle(channel, (event, ...args) => {
      assertTrustedSender(event)
      return listener(event, ...args)
    })
  }

  function ensureSettingsSaved(): void {
    if (!settings?.flush()) {
      throw new Error(
        mt('设置已在本次运行中生效，但写入磁盘失败：{error}', {
          error: settings?.getLastWriteError() ?? mt('未知错误')
        })
      )
    }
  }

  function registerIpc(): void {
    deps.registerAppIpc(handle, {
      settings,
      usage,
      history,
      favorites,
      windows,
      updater,
      uiLocale,
      mt,
      state,
      broadcastState,
      applySideEffects,
      ensureSettingsSaved,
      getHookStatus: () => selection?.status ?? 'stopped',
      restartSelection: () => selection?.restart(),
      listApps: (force: boolean) =>
        isSelftest && env['ZHUJIE_DEMO_APPS'] === '1'
          ? DEMO_APPS
          : deps.listInstalledApps(force),
      quit: () => {
        windows?.markQuitting()
        app.quit()
      }
    })
  }

  function startServices(): void {
    const dataDir = app.getPath('userData')
    deps.configureLogger(dataDir)
    try {
      app.setAccessibilitySupportEnabled(true)
    } catch {
      /* not supported on this platform */
    }
    settings = deps.createSettingsStore(dataDir, {
      encrypt: (key) => {
        if (!deps.safeStorage.isEncryptionAvailable()) {
          throw new Error('系统安全存储不可用，无法保存 API Key')
        }
        return `enc:${deps.safeStorage.encryptString(key).toString('base64')}`
      },
      decrypt: (value) => {
        if (value.startsWith('enc:')) {
          return deps.safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'))
        }
        if (value.startsWith('plain:')) {
          return Buffer.from(value.slice(6), 'base64').toString('utf8')
        }
        return ''
      }
    })
    usage = deps.createUsageStore(dataDir)
    history = deps.createHistoryStore(dataDir)
    favorites = deps.createFavoriteStore(dataDir)
    if (app.isPackaged && settings.get().launchAtLogin) {
      app.setLoginItemSettings({
        openAtLogin: true,
        path: deps.execPath,
        args: ['--hidden']
      })
    }
    windows = deps.createWindowManager(
      (enabled) => setEnabled(enabled),
      () => settings?.get().enabled ?? false,
      () => uiLocale()
    )
    windows.createChip()
    windows.createTray()
    updater = deps.createUpdater({
      currentVersion: app.getVersion(),
      onStatus: () => broadcastState(),
      onProgress: (progress: number, message: string) =>
        windows?.settings?.webContents.send('update:progress', { progress, message }),
      onBeforeInstall: () => {
        windows?.markQuitting()
        setTimeout(() => app.quit(), 700)
      },
      shouldAutoDownload: () => settings?.get().autoDownloadUpdates ?? false,
      onAvailable: (latest: string) => promptUpdateDownload(latest),
      getLocale: () => uiLocale()
    })
    const applyResult = updater.readApplyResult()
    if (applyResult) updater.reportApplyResult(applyResult)

    selection = deps.createSelection({
      onSelection: deps.handleSelection,
      onMouseDown: deps.handleMouseDown,
      onWheel: () => deps.hideChip(),
      onEscape: () => {
        deps.hideChip()
        // 面板聚焦时交给渲染层处理，避免打断输入法的候选词取消
        const panel = windows?.panel
        if (panel && !panel.isDestroyed() && panel.isFocused()) return
        deps.abortActiveAnnotation()
        windows?.closePanel()
      },
      onStatus: () => broadcastState()
    })
    deps.initAnnotationFlow({
      settings,
      usage,
      history,
      favorites,
      windows,
      uiLocale,
      broadcastState
    })
    if (settings.get().enabled) selection.start()

    registerIpc()
    deps.onServicesReady?.(instance)
  }

  async function refreshLocalModels(): Promise<void> {
    if (!settings) return
    let changed = false
    for (const provider of settings.get().providers) {
      if (provider.models.length > 0) continue
      if (!deps.isLocalBaseUrl(provider.baseUrl)) continue
      try {
        const models = await deps.listModels(provider, settings.apiKey(provider.id), 2500)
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

  function run(): void {
    if (isSelftest) {
      const dir = join(app.getPath('temp'), 'zhujie-selftest')
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true })
      app.setPath('userData', dir)
    }

    const gotLock = isSelftest || app.requestSingleInstanceLock()
    if (!gotLock) app.quit()

    app.setAppUserModelId('local.zhujie.app')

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

    app.on('web-contents-created', (_event: never, contents: { setWindowOpenHandler(h: () => { action: string }): void }) => {
      contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    })

    void app.whenReady().then(() => {
      if (!gotLock) return
      deps.session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => {
        callback(false)
      })
      deps.session.defaultSession.setPermissionCheckHandler(() => false)
      startServices()
      if (isSelftest) {
        // 自测脚本由 index.ts 侧注入：它依赖真实的 Electron 窗口，不属于装配逻辑。
        return
      }
      const explicitSettings = argv.includes('--show-settings')
      const needsSetup = !settings?.get().defaultModel
      const autoOpen = !argv.includes('--hidden') && needsSetup
      if (explicitSettings || autoOpen) windows?.openSettings()
      setTimeout(() => void refreshLocalModels(), 800)
      if (settings?.get().checkUpdatesOnStartup && updater?.getStatus().phase !== 'error') {
        setTimeout(() => void updater?.check(), 6000)
      }
    })
  }

  const instance: AppInstance = {
    run,
    startServices,
    state,
    broadcastState,
    getSelection: () => selection,
    getUpdater: () => updater,
    getWindows: () => windows,
    getSettings: () => settings,
    getUsage: () => usage,
    getHistory: () => history,
    getFavorites: () => favorites
  }
  return instance
}
