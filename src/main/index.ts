/**
 * 主进程入口。
 *
 * 这个文件只做一件事：把**真实依赖**交给 `createApp`，然后启动。
 * 装配逻辑全部在 `appBootstrap.ts` —— 因为本文件一被 import 就会
 * `requestSingleInstanceLock()`、`setAppUserModelId()`、注册 `app.on(...)`，
 * 在单测进程里加载它只会拿到一堆副作用，测不了任何东西。
 *
 * 改动本文件时只允许改「传什么依赖进去」，不要在这里加业务逻辑；
 * 需要加逻辑就加到 appBootstrap.ts，那样才是可测的。
 */
import { Notification, app, dialog, ipcMain, safeStorage, session } from 'electron'
import { isLocalBaseUrl, listModels } from './ai.ts'
import {
  abortActiveAnnotation,
  handleMouseDown,
  handleSelection,
  hideChip,
  initAnnotationFlow
} from './annotationFlow.ts'
import { createApp } from './appBootstrap.ts'
import { listInstalledApps } from './apps.ts'
import { FavoriteStore } from './favorites.ts'
import { HistoryStore } from './history.ts'
import { configureLogger } from './logger.ts'
import { registerAppIpc } from './ipcRegistration.ts'
import { isTrustedRendererUrl, rendererFileUrl } from './security.ts'
import { SelectionService } from './selection.ts'
import { SettingsStore } from './settings.ts'
import { UpdateManager } from './updates.ts'
import { UsageStore } from './usage.ts'
import { WindowManager } from './windows.ts'
import { resolveLocale, translate } from '../shared/i18n.ts'

const isSelftest = process.argv.includes('--selftest')

const instance = createApp({
  app,
  session,
  ipcMain: ipcMain as never,
  dialog,
  notification: Notification,
  safeStorage,

  argv: process.argv,
  env: process.env,
  platform: process.platform,
  execPath: process.execPath,
  execDir: __dirname,

  // 构造器全部原样透传：装配层不关心怎么 new，只关心怎么接。
  createSettingsStore: (path, crypto) => new SettingsStore(path, crypto as never) as never,
  createUsageStore: (path) => new UsageStore(path),
  createHistoryStore: (path) => new HistoryStore(path),
  createFavoriteStore: (path) => new FavoriteStore(path),
  createWindowManager: (onEnableToggle, isEnabled, getLocale) =>
    new WindowManager(onEnableToggle, isEnabled, getLocale),
  createUpdater: (options) => new UpdateManager(options as never),
  createSelection: (options) => new SelectionService(options as never),

  configureLogger,
  registerAppIpc: (handle, deps) => registerAppIpc(handle as never, deps as never),
  initAnnotationFlow: (deps) => initAnnotationFlow(deps as never),
  handleSelection,
  handleMouseDown,
  hideChip,
  abortActiveAnnotation,
  listInstalledApps,
  listModels,
  isLocalBaseUrl,
  resolveLocale,
  translate,
  rendererFileUrl,
  isTrustedRendererUrl,

  // 自测需要「服务已就绪」的实例集合，而且它依赖真实 Electron 窗口 ——
  // 属于运行时验证而非装配逻辑，所以挂在这个回调里而不是写进 appBootstrap。
  onServicesReady: (ready) => {
    if (!isSelftest) return
    void import('./selftest.ts').then(({ runSelfTest }) =>
      runSelfTest({
        windows: ready.getWindows() as never,
        settings: ready.getSettings() as never,
        usage: ready.getUsage() as never,
        history: ready.getHistory() as never,
        favorites: ready.getFavorites() as never,
        stopSelection: () => ready.getSelection()?.stop(),
        hookStatus: () => ready.getSelection()?.status ?? 'stopped',
        state: () => ready.state()
      })
    )
  }
})

instance.run()
