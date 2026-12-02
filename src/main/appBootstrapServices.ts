/**
 * 服务创建 —— 从 `appBootstrap.ts` 的 `startServices` 迁出的核心装配块。
 *
 * 为什么单独成模块：这里是整条装配线里最容易接错的部分 —— 四个 store 的创建
 * 顺序、窗口回调接谁、更新器/取词钩子的每个回调对应哪个副作用、最后把实例
 * 接线表交给 IPC 层。这些接错了应用照样能编译、能过单测，只在真实运行时
 * 表现为「托盘勾选对不上」「退出没停钩子」。隔离成工厂后，测试不需要先
 * 构造完整的 createApp 就能逐项验证接线。
 *
 * 搬运原则：逐行对照原 `startServices`（含末尾的 IPC 接线注册），
 * **逻辑与执行顺序零改动**。原实现里的闭包可变量（settings/windows/…）
 * 在这里变成工厂局部常量；appBootstrap 侧通过返回值拿走实例继续编排。
 *
 * 依赖方向：只被 `appBootstrap.ts` 引用，不反向依赖它。
 * 类型全部在本文件内用「窄接口」声明，与 appBootstrap 的同名类型结构化对齐。
 */

import type { AppState, ProviderView, SettingsView } from '../shared/types.ts'
import type { StoredSettings } from './settings.ts'
import type { Locale } from '../shared/i18n.ts'

/** 自测用的假应用列表（仅 `--selftest` + ZHUJIE_DEMO_APPS=1 时生效）。 */
export interface AppEntryLike {
  processName: string
  name: string
  running: boolean
  installed: boolean
  title?: string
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

export interface StoreLike {
  clear?: () => void
}

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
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

/** 服务创建阶段用到的 app 能力子集（AppLike 的结构化窄化）。 */
export interface ServicesApp {
  getPath(name: string): string
  getVersion(): string
  readonly isPackaged: boolean
  setAccessibilitySupportEnabled(enabled: boolean): void
  setLoginItemSettings(settings: { openAtLogin: boolean; path: string; args: string[] }): void
  quit(): void
}

/** 只写用到的字段，与 appBootstrapIpc 的 IpcInvokeEventLike 同形。 */
export interface ServicesIpcEvent {
  senderFrame?: { url?: string } | null
}

/** 与 appBootstrap 的 HandleLike 同形：经过信任包装的 IPC 注册函数。 */
export type ServicesHandle = (
  channel: string,
  listener: (event: ServicesIpcEvent, ...args: never[]) => unknown
) => void

/** createSettingsStore 的第二个参数（API Key 加解密适配器）。 */
export interface SettingsCrypto {
  encrypt(k: string): string
  decrypt(v: string): string
}

/** 服务创建所需的全部外部依赖（AppBootstrapDeps 的结构化子集）。 */
export interface ServicesContext {
  app: ServicesApp
  safeStorage: SafeStorageLike
  argv: string[]
  env: Record<string, string | undefined>
  execPath: string

  createSettingsStore(path: string, crypto: SettingsCrypto): SettingsStoreLike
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
  registerAppIpc(handle: ServicesHandle, deps: unknown): void
  initAnnotationFlow(deps: unknown): void
  handleSelection: unknown
  handleMouseDown: unknown
  hideChip(): void
  abortActiveAnnotation(): void
  listInstalledApps(force: boolean): Promise<AppEntryLike[]> | AppEntryLike[]
}

/**
 * 服务实例反接回装配层的回调。全部用函数而不是直传对象，
 * 因为这些回调操作的都是 appBootstrap 闭包里的可变装配状态。
 */
export interface ServicesHooks {
  setEnabled(enabled: boolean): void
  uiLocale(): Locale
  broadcastState(): void
  promptUpdateDownload(latest: string): void
  mt(key: string, params?: Record<string, string | number>): string
  state(): AppState
  applySideEffects(patch: { enabled?: boolean; launchAtLogin?: boolean }): void
  ensureSettingsSaved(): void
  handle: ServicesHandle
}

/** createServices 的产物：七个服务实例，appBootstrap 拿去赋回闭包变量。 */
export interface CreatedServices {
  settings: SettingsStoreLike
  usage: StoreLike
  history: StoreLike
  favorites: StoreLike
  windows: WindowManagerLike
  updater: UpdaterLike
  selection: SelectionLike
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

/**
 * 创建全部服务实例并接线。执行顺序与原 startServices 完全一致：
 * logger → 辅助功能开关 → 四个 store → 开机自启 → 窗口 → 更新器 →
 * 取词钩子 → 注解流程 → 按启用状态启动钩子 → IPC 接线。
 */
export function createServices(context: ServicesContext, hooks: ServicesHooks): CreatedServices {
  const { app, env } = context
  const isSelftest = context.argv.includes('--selftest')

  const dataDir = app.getPath('userData')
  context.configureLogger(dataDir)
  try {
    app.setAccessibilitySupportEnabled(true)
  } catch {
    /* not supported on this platform */
  }
  const settings = context.createSettingsStore(dataDir, {
    encrypt: (key) => {
      if (!context.safeStorage.isEncryptionAvailable()) {
        throw new Error('系统安全存储不可用，无法保存 API Key')
      }
      return `enc:${context.safeStorage.encryptString(key).toString('base64')}`
    },
    decrypt: (value) => {
      if (value.startsWith('enc:')) {
        return context.safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'))
      }
      if (value.startsWith('plain:')) {
        return Buffer.from(value.slice(6), 'base64').toString('utf8')
      }
      return ''
    }
  })
  const usage = context.createUsageStore(dataDir)
  const history = context.createHistoryStore(dataDir)
  const favorites = context.createFavoriteStore(dataDir)
  if (app.isPackaged && settings.get().launchAtLogin) {
    app.setLoginItemSettings({
      openAtLogin: true,
      path: context.execPath,
      args: ['--hidden']
    })
  }
  const windows = context.createWindowManager(
    (enabled) => hooks.setEnabled(enabled),
    () => settings.get().enabled ?? false,
    () => hooks.uiLocale()
  )
  windows.createChip()
  windows.createTray()
  const updater = context.createUpdater({
    currentVersion: app.getVersion(),
    onStatus: () => hooks.broadcastState(),
    onProgress: (progress: number, message: string) =>
      windows.settings?.webContents.send('update:progress', { progress, message }),
    onBeforeInstall: () => {
      windows.markQuitting()
      setTimeout(() => app.quit(), 700)
    },
    shouldAutoDownload: () => settings.get().autoDownloadUpdates ?? false,
    onAvailable: (latest: string) => hooks.promptUpdateDownload(latest),
    getLocale: () => hooks.uiLocale()
  })
  const applyResult = updater.readApplyResult()
  if (applyResult) updater.reportApplyResult(applyResult)

  const selection = context.createSelection({
    onSelection: context.handleSelection,
    onMouseDown: context.handleMouseDown,
    onWheel: () => context.hideChip(),
    onEscape: () => {
      context.hideChip()
      // 面板聚焦时交给渲染层处理，避免打断输入法的候选词取消
      const panel = windows.panel
      if (panel && !panel.isDestroyed() && panel.isFocused()) return
      context.abortActiveAnnotation()
      windows.closePanel()
    },
    onStatus: () => hooks.broadcastState()
  })
  context.initAnnotationFlow({
    settings,
    usage,
    history,
    favorites,
    windows,
    uiLocale: hooks.uiLocale,
    broadcastState: hooks.broadcastState
  })
  if (settings.get().enabled) selection.start()

  // 原实现里的 registerIpc：把创建好的实例交给 IPC 层（接线表），
  // 必须在所有服务就绪之后调用，顺序被 tests/appBootstrap.test.ts 锁定。
  context.registerAppIpc(hooks.handle, {
    settings,
    usage,
    history,
    favorites,
    windows,
    updater,
    uiLocale: hooks.uiLocale,
    mt: hooks.mt,
    state: hooks.state,
    broadcastState: hooks.broadcastState,
    applySideEffects: hooks.applySideEffects,
    ensureSettingsSaved: hooks.ensureSettingsSaved,
    getHookStatus: () => selection.status,
    restartSelection: () => selection.restart(),
    listApps: (force: boolean) =>
      isSelftest && env['ZHUJIE_DEMO_APPS'] === '1'
        ? DEMO_APPS
        : context.listInstalledApps(force),
    quit: () => {
      windows.markQuitting()
      app.quit()
    }
  })

  return { settings, usage, history, favorites, windows, updater, selection }
}
