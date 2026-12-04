/**
 * 端口类型集中定义 —— 装配层（appBootstrap / appBootstrapServices）与组合根（index.ts）
 * 之间的契约。
 *
 * 为什么单独成模块：同一种「IPC 注册函数」形状原先在 appBootstrap、appBootstrapServices、
 * appBootstrapIpc 里各写了一份，改一处忘一处时结构类型会静默失配 —— 只在真实运行时
 * 表现为「某条通道没经过来源校验」或「注册完却没人转发」。集中到一处后三边引用同一个别名，
 * 失配变成编译错误。
 *
 * 两条互相拉扯的约束决定了这里的形状：
 *
 * 1. 端口描述「应用需要对方提供什么」，而不是「Electron 是什么」：`IpcMainPort` 只有
 *    `handle`，`SafeStorageLike` 只有加解密三件事，没人被迫携带用不到的能力。
 *
 * 2. 但监听器拿到的是**真实 Electron 事件**：信任包装把真事件原样转发给业务监听器，
 *    因此端口里的事件类型必须是 `IpcMainInvokeEvent`。旧的写法（自制窄事件 + `...args: never[]`）
 *    在结构上永远无法与真实 `ipcMain` 对齐 —— `never[]` 表示「永不接受任何参数」，
 *    真实签名里的 `any[]` 不能赋给它，反向转发同样走不通，这正是 index.ts 里那批
 *    `as never` 的根因。改用真类型后，真实 `ipcMain` 与各 IPC 模块的监听器（都用真事件）
 *    能直接互相赋值，一处断言都不需要。
 *
 * `import type` 在编译后完全擦除，因此本文件被 appBootstrap（Node 单测里直接加载）引用时
 * 不会产生任何 `require('electron')`：单测进程不会加载 Electron 运行时。
 *
 * 依赖方向：appPorts 只依赖被描述的对象（shared 类型 + 两个 deps 类型的形状），
 * appBootstrapServices / appBootstrap 引用本文件，反向不存在。
 */

import type { IpcMainInvokeEvent } from 'electron'
import type { ProviderView, SettingsView } from '../shared/types.ts'
import type { StoredSettings } from './settings.ts'
import type { FlowDeps } from './annotationFlow.ts'
import type { AppIpcDeps } from './ipcRegistration.ts'

/* ------------------------------------------------------------------ *
 * IPC 端口
 * ------------------------------------------------------------------ */

/**
 * IPC 监听器端口。
 *
 * 参数不建模（`unknown[]`，不是 `never[]`）：每个通道自己断言参数形状，
 * 注册层只负责把事件与参数原样转发。`never[]` 会让「转发」这件事在类型上不可能。
 */
export type IpcListener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

/** ipcMain 端口：装配层只用到「注册一个 invoke 通道」这一件事。 */
export interface IpcMainPort {
  handle(channel: string, listener: IpcListener): void
}

/** 经过来源校验包装的注册函数端口：所有应用 IPC 都必须经它注册。 */
export type HandlePort = (channel: string, listener: IpcListener) => void

/* ------------------------------------------------------------------ *
 * 服务/store 端口：装配时用到的成员，具体实现见各自模块
 * ------------------------------------------------------------------ */

export interface SettingsStoreLike {
  get(): StoredSettings
  update(patch: Record<string, unknown>): void
  flush(): boolean
  /**
   * 最近一次写盘失败原因。
   *
   * 三个空值都收：具体实现返回 `null`，假实现常返回 `undefined`，
   * 调用方用 `?? 兜底文案` 一视同仁。收窄成单一空值只会让真实对象或假实现
   * 其中一边无法自然赋值（那正是以前必须写断言的另一处）。
   */
  getLastWriteError(): string | null | undefined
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

/** 自测用的假应用列表项（仅 `--selftest` + ZHUJIE_DEMO_APPS=1 时生效）。 */
export interface AppEntryLike {
  processName: string
  name: string
  running: boolean
  installed: boolean
  title?: string
}

/** createSettingsStore 的第二个参数（API Key 加解密适配器）。 */
export interface SettingsCrypto {
  encrypt(k: string): string
  decrypt(v: string): string
}

/** 服务创建阶段用到的 app 能力子集。 */
export interface ServicesApp {
  getPath(name: string): string
  getVersion(): string
  readonly isPackaged: boolean
  setAccessibilitySupportEnabled(enabled: boolean): void
  setLoginItemSettings(settings: { openAtLogin: boolean; path: string; args: string[] }): void
  quit(): void
}

/* ------------------------------------------------------------------ *
 * 服务接线端口：由 Omit 从真实依赖类型派生
 * ------------------------------------------------------------------ */

/**
 * `initAnnotationFlow` 的依赖端口。
 *
 * 用 `Omit<FlowDeps, …>` 派生：真实依赖表里那几个**具体类**（含私有成员，结构类型无法
 * 反向构造）换成窄端口，其余字段（回调）原样保留。这样装配层看到的回调签名与最终
 * 使用方严格一致，不会因为「两边各写一份」而漂移。
 */
export type FlowPorts = Omit<
  FlowDeps,
  'settings' | 'usage' | 'history' | 'favorites' | 'windows'
> & {
  settings: SettingsStoreLike
  usage: StoreLike
  history: StoreLike
  favorites: StoreLike
  windows: WindowManagerLike
}

/** `registerAppIpc` 的依赖端口：同上，另外更新器也是具体类，一并换成窄端口。 */
export type AppIpcPorts = Omit<
  AppIpcDeps,
  'settings' | 'usage' | 'history' | 'favorites' | 'windows' | 'updater'
> & {
  settings: SettingsStoreLike
  usage: StoreLike
  history: StoreLike
  favorites: StoreLike
  windows: WindowManagerLike
  updater: UpdaterLike
}
