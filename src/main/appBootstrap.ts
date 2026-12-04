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
 *
 * 职责拆分（只迁实现，不改行为）：四块自包含的职责迁到了叶子模块，
 * 依赖方向单向（本文件引用它们，它们不回头引用本文件）：
 * - `appBootstrapIpc.ts`：IPC 来源校验与信任包装（安全闸门，单点强制）
 * - `appBootstrapUpdatePrompt.ts`：更新提示（通知/对话框分支 + 版本去重）
 * - `appBootstrapStartupTasks.ts`：ready 后的启动任务（本地模型补拉）
 * - `appBootstrapServices.ts`：startServices 的服务创建与接线
 *   （store/窗口/更新器/取词钩子的实例化 + IPC 接线表，本文件只保留编排）
 */

/** 这里只写用到的字段，避免把整个 Electron 类型面拖进来。 */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { AppState, SettingsView } from '../shared/types.ts'
import type { Locale } from '../shared/i18n.ts'
import type { AppIpcPorts, FlowPorts, HandlePort, IpcMainPort } from './appPorts.ts'
import type { SelectionHandlers } from './selectionCore.ts'
import type { UpdateManagerOptions } from './updates.ts'
import { buildAppState } from './appLogic.ts'
import { createTrustedHandle } from './appBootstrapIpc.ts'
import { createUpdatePrompt } from './appBootstrapUpdatePrompt.ts'
import { refreshLocalModels } from './appBootstrapStartupTasks.ts'
import {
  createServices,
  type AppEntryLike,
  type CreatedServices,
  type SafeStorageLike,
  type SelectionLike,
  type SettingsCrypto,
  type SettingsStoreLike,
  type StoreLike,
  type UpdaterLike,
  type WindowManagerLike
} from './appBootstrapServices.ts'

/**
 * 服务/store 的类型随服务创建块迁到了叶子模块；这里再导出一次，
 * 保持本文件原有的导出面不变（index.ts 与既有测试不需要跟着改）。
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
  SettingsCrypto,
  SettingsStoreLike,
  StoreLike,
  UpdaterLike,
  WindowManagerLike
} from './appBootstrapServices.ts'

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

/**
 * IPC 端口的规范形状在 `appPorts.ts`：监听器拿到的是真实 Electron 事件，
 * 参数不建模（`unknown[]`）。以前这里自制的窄事件 + `...args: never[]`
 * 与真实 `ipcMain` 结构上无法对齐，导致 index.ts 必须写 `as never`。
 */
export type IpcMainLike = IpcMainPort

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

export interface ModelProviderLike {
  id: string
  baseUrl: string
  models: string[]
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
  /** selftest 清理临时目录用的 rm，可注入假实现（默认 node:fs.rmSync）。 */
  rmSyncForSelftest?(path: string, options: { recursive: boolean; force: boolean }): void

  createSettingsStore(path: string, crypto: SettingsCrypto): SettingsStoreLike
  createUsageStore(path: string): StoreLike
  createHistoryStore(path: string): StoreLike
  createFavoriteStore(path: string): StoreLike
  createWindowManager(
    onEnableToggle: (enabled: boolean) => void,
    isEnabled: () => boolean,
    getLocale: () => Locale
  ): WindowManagerLike
  createUpdater(options: UpdateManagerOptions): UpdaterLike
  createSelection(options: SelectionHandlers): SelectionLike

  configureLogger(dir: string): void
  registerAppIpc(handle: HandleLike, deps: AppIpcPorts): void
  initAnnotationFlow(deps: FlowPorts): void
  handleSelection: SelectionHandlers['onSelection']
  handleMouseDown: SelectionHandlers['onMouseDown']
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

/** 经过信任包装的注册函数端口（规范形状见 appPorts.ts）。 */
export type HandleLike = HandlePort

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

/**
 * 清理并重建 selftest 的临时 userData 目录。
 *
 * 为什么 rm 失败绝不能抛出：run() 在 whenReady 之前的启动路径上没有任何
 * try-catch 兜底，这里一抛就是 uncaughtException → Electron 弹出可见的
 * 错误对话框，违反「selftest 不弹窗」红线。而残留 userData 对 selftest
 * 无害（每次写入全新 settings），所以清理失败就带着旧残留继续跑。
 * rm 做成可注入参数，测试才能覆盖 EPERM 分支。
 */
export function prepareSelftestDir(
  dir: string,
  rm: (path: string, options: { recursive: boolean; force: boolean }) => void = rmSync
): void {
  try {
    rm(dir, { recursive: true, force: true })
  } catch (error) {
    console.warn(
      `[selftest] 清理临时目录失败，带残留继续：${String((error as Error)?.message ?? error)}`
    )
  }
  mkdirSync(dir, { recursive: true })
}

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

  /** 更新提示（去重、通知/对话框分支）已迁到 appBootstrapUpdatePrompt.ts。 */
  const promptUpdateDownload = createUpdatePrompt(
    {
      settingsWindow: () => windows?.settings ?? null,
      openSettings: () => windows?.openSettings(),
      download: () => void updater?.download(),
      mt
    },
    { dialog: deps.dialog, notification: deps.notification }
  )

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

  /** 来源校验与信任包装已迁到 appBootstrapIpc.ts；所有应用 IPC 必须经这里注册。 */
  const handle: HandleLike = createTrustedHandle(
    {
      ipcMain: deps.ipcMain,
      rendererFileUrl: deps.rendererFileUrl,
      isTrustedRendererUrl: deps.isTrustedRendererUrl
    },
    env,
    deps.execDir
  )

  function ensureSettingsSaved(): void {
    if (!settings?.flush()) {
      throw new Error(
        mt('设置已在本次运行中生效，但写入磁盘失败：{error}', {
          error: settings?.getLastWriteError() ?? mt('未知错误')
        })
      )
    }
  }

  /**
   * 服务创建与接线已迁到 appBootstrapServices.ts；这里只保留编排：
   * 建服务 → 把实例赋回闭包变量 → 通知装配完成（原顺序：IPC 接线在
   * createServices 内部完成，之后才轮到 onServicesReady）。
   */
  function startServices(): void {
    const created: CreatedServices = createServices(deps, {
      setEnabled,
      uiLocale,
      mt,
      state,
      broadcastState,
      applySideEffects,
      ensureSettingsSaved,
      promptUpdateDownload,
      handle
    })
    ;({ settings, usage, history, favorites, windows, updater, selection } = created)
    deps.onServicesReady?.(instance)
  }

  function run(): void {
    if (isSelftest) {
      const dir = join(app.getPath('temp'), 'zhujie-selftest')
      // 清理失败（EPERM 等）绝不抛出，带残留继续；否则 uncaughtException 会弹可见错误框。
      prepareSelftestDir(dir, deps.rmSyncForSelftest)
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
      // 本地模型补拉已迁到 appBootstrapStartupTasks.ts；800ms 是给本地
      // 推理服务留的启动余量，改动前先看那边的测试。
      setTimeout(
        () =>
          void refreshLocalModels(
            settings,
            { listModels: deps.listModels, isLocalBaseUrl: deps.isLocalBaseUrl },
            broadcastState
          ),
        800
      )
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
