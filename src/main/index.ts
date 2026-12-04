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
 *
 * 关于两处「窄端口 → 具体类」的桥接（`flowDepsOf` / `appIpcDepsOf`）：
 * `initAnnotationFlow` 与 `registerAppIpc` 的依赖表用的是具体类（SettingsStore 等，
 * 它们含私有成员，结构类型无法反向构造），而装配层只认识窄端口。
 * 组合根是唯一同时知道「真实实例」的地方，所以由这里做最后一次收窄 ——
 * 用 `instanceof` 校验后再交出实例：既没有类型断言，也保证不会把
 * 非真实实现悄悄带进业务层（不满足就启动时报错，而不是运行时才怪）。
 */
import { Notification, app, dialog, ipcMain, safeStorage, session } from 'electron'
import { isLocalBaseUrl, listModels } from './ai.ts'
import {
  abortActiveAnnotation,
  type FlowDeps,
  handleMouseDown,
  handleSelection,
  hideChip,
  initAnnotationFlow
} from './annotationFlow.ts'
import { createApp } from './appBootstrap.ts'
import type { AppIpcPorts, FlowPorts } from './appPorts.ts'
import { listInstalledApps } from './apps.ts'
import { FavoriteStore } from './favorites.ts'
import { HistoryStore } from './history.ts'
import { configureLogger } from './logger.ts'
import { type AppIpcDeps, registerAppIpc } from './ipcRegistration.ts'
import { isTrustedRendererUrl, rendererFileUrl } from './security.ts'
import { SelectionService } from './selection.ts'
import { SettingsStore } from './settings.ts'
import { UpdateManager } from './updates.ts'
import { UsageStore } from './usage.ts'
import { WindowManager } from './windows.ts'
import { resolveLocale, translate } from '../shared/i18n.ts'

/** 装配层五个 store/窗口实例的具体类型（`concreteServices` 的返回值）。 */
interface ConcreteServices {
  settings: SettingsStore
  usage: UsageStore
  history: HistoryStore
  favorites: FavoriteStore
  windows: WindowManager
}

/**
 * 把窄端口收窄回具体实现。
 *
 * 只接受真实实例：装配层拿到的东西只可能来自本文件注入的工厂，
 * 所以 `instanceof` 一定成立；不成立说明有人往端口里塞了非真实实现，
 * 此时立即抛错（启动期）比留到业务层报「某方法不是函数」更好定位。
 */
function concrete<T>(value: unknown, ctor: new (...args: never[]) => T, label: string): T {
  if (!(value instanceof ctor)) {
    throw new Error(`[bootstrap] ${label} 不是真实实现，装配层无法桥接到具体类型`)
  }
  return value
}

/**
 * 五个 store/窗口实例的收窄集中在这里，两个依赖表共用。
 * 端口只保证「有这些能力」，具体类身份由组合根给回。
 */
function concreteServices(ports: FlowPorts | AppIpcPorts): ConcreteServices {
  return {
    settings: concrete(ports.settings, SettingsStore, 'SettingsStore'),
    usage: concrete(ports.usage, UsageStore, 'UsageStore'),
    history: concrete(ports.history, HistoryStore, 'HistoryStore'),
    favorites: concrete(ports.favorites, FavoriteStore, 'FavoriteStore'),
    windows: concrete(ports.windows, WindowManager, 'WindowManager')
  }
}

/** 注解流依赖表：端口里的窄服务换成具体实例，回调原样透传。 */
function flowDepsOf(ports: FlowPorts): FlowDeps {
  return { ...ports, ...concreteServices(ports) }
}

/** IPC 接线表：同上，更新器也是具体类。 */
function appIpcDepsOf(ports: AppIpcPorts): AppIpcDeps {
  return {
    ...ports,
    ...concreteServices(ports),
    updater: concrete(ports.updater, UpdateManager, 'UpdateManager')
  }
}

const isSelftest = process.argv.includes('--selftest')

const instance = createApp({
  app,
  session,
  ipcMain,
  dialog,
  notification: Notification,
  safeStorage,

  argv: process.argv,
  env: process.env,
  platform: process.platform,
  execPath: process.execPath,
  execDir: __dirname,

  // 构造器全部原样透传：装配层不关心怎么 new，只关心怎么接。
  // 选项类型与构造器参数同名同形（UpdateManagerOptions / SelectionHandlers），
  // 所以真实实现与测试假实现都能直接赋值，不需要断言。
  createSettingsStore: (path, crypto) => new SettingsStore(path, crypto),
  createUsageStore: (path) => new UsageStore(path),
  createHistoryStore: (path) => new HistoryStore(path),
  createFavoriteStore: (path) => new FavoriteStore(path),
  createWindowManager: (onEnableToggle, isEnabled, getLocale) =>
    new WindowManager(onEnableToggle, isEnabled, getLocale),
  createUpdater: (options) => new UpdateManager(options),
  createSelection: (options) => new SelectionService(options),

  configureLogger,
  registerAppIpc: (handle, deps) => registerAppIpc(handle, appIpcDepsOf(deps)),
  initAnnotationFlow: (deps) => initAnnotationFlow(flowDepsOf(deps)),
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
        // selftest 的依赖表用具体类（要驱动窗口、读 store 详情），同样在这里收窄。
        windows: concrete(ready.getWindows(), WindowManager, 'WindowManager'),
        settings: concrete(ready.getSettings(), SettingsStore, 'SettingsStore'),
        usage: concrete(ready.getUsage(), UsageStore, 'UsageStore'),
        history: concrete(ready.getHistory(), HistoryStore, 'HistoryStore'),
        favorites: concrete(ready.getFavorites(), FavoriteStore, 'FavoriteStore'),
        stopSelection: () => ready.getSelection()?.stop(),
        hookStatus: () => ready.getSelection()?.status ?? 'stopped',
        state: () => ready.state()
      })
    )
  }
})

instance.run()
