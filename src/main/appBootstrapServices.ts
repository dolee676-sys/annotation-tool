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
 * 端口类型（窄接口、IPC 注册函数、服务接线表）集中在 `appPorts.ts`；
 * 本文件只声明「服务创建」自身的编排类型，并从 appPorts 再导出一次，
 * 保持既有 import 位置不变。
 */

import type { AppState } from '../shared/types.ts'
import type { Locale } from '../shared/i18n.ts'
import type { RawSelection, SelectionHandlers } from './selectionCore.ts'
import type { UpdateManagerOptions } from './updates.ts'
import type {
  AppEntryLike,
  AppIpcPorts,
  FlowPorts,
  HandlePort,
  SafeStorageLike,
  SelectionLike,
  ServicesApp,
  SettingsCrypto,
  SettingsStoreLike,
  StoreLike,
  UpdaterLike,
  WindowManagerLike
} from './appPorts.ts'

/**
 * 端口类型统一从 `appPorts.ts` 再导出：既有调用方（appBootstrap、测试）
 * 继续按原路径 import，不必跟着搬家。
 */
export type {
  AppEntryLike,
  AppIpcPorts,
  FlowPorts,
  HandlePort,
  IpcListener,
  IpcMainPort,
  SafeStorageLike,
  SelectionLike,
  ServicesApp,
  SettingsCrypto,
  SettingsStoreLike,
  StoreLike,
  UpdaterLike,
  WindowManagerLike
} from './appPorts.ts'

/** 鼠标点位端口：与 `selectionCore` 的 `MousePoint` 同形，避免为此引入运行时依赖。 */
export interface MousePointPort {
  x: number
  y: number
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
  /** 更新器选项就是 `UpdateManagerOptions`：回调逐个对齐，不再用不透明对象。 */
  createUpdater(options: UpdateManagerOptions): UpdaterLike
  /** 取词钩子选项就是 `SelectionHandlers`（纯接口，真实类与测试假实现都能直接赋值）。 */
  createSelection(options: SelectionHandlers): SelectionLike

  configureLogger(dir: string): void
  registerAppIpc(handle: HandlePort, deps: AppIpcPorts): void
  initAnnotationFlow(deps: FlowPorts): void
  handleSelection(data: RawSelection): void
  handleMouseDown(point: MousePointPort): void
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
  handle: HandlePort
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
