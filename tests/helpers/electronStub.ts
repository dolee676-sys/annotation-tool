/**
 * `electron` 的最小假实现，只在测试进程里顶替真实的 electron 包。
 *
 * 为什么需要它：`src/main/annotationFlow.ts` 第一行就是
 * `import { app, BrowserWindow, screen } from 'electron'`。Node 直接加载时
 * `electron` 是 CommonJS 包（导出的是可执行文件路径字符串），
 * 会报 `Named export 'screen' not found`，模块根本进不来。
 * 把 specifier `electron` 重定向到本文件（见 ./moduleResolveHooks.ts）后，
 * 生产代码一行都不用改就能在纯 Node 下被加载。
 *
 * 只实现被真正调用的 API，且每个都标注调用点。任何本文件没导出的命名导出，
 * 一旦被静态 import，会立刻以 `does not provide an export named ...` 失败——
 * 这是刻意的：宁可响亮失败，也不静默返回 undefined 让用例假绿。
 *
 * 调用点（均已 grep 核对）：
 * - `app.getPath('userData')`：annotationFlow.ts:103（debug 日志）、:218（context.log）
 * - `BrowserWindow.getFocusedWindow()`：annotationFlow.ts:563（handleMouseDown 的关面板判定）
 * - `screen`：annotationFlow.ts:97 传给 initSelectionFlow；
 *   另外 `src/main/selection.ts` 的 toDipPoint 用 `screen.getPrimaryDisplay().scaleFactor`
 *   与可选的 `screen.screenToDipPoint`
 * - `dialog`：`src/main/projectConfirm.ts` 静态 import 了它（只在真弹窗时调用），
 *   必须提供同名导出，否则 ESM 链接阶段就失败。本文件里它是**未被调用**的占位。
 */

/** userData 目录：日志类代码只在 env 开启时写盘，这里给一个不存在的固定路径即可。 */
const USER_DATA = '/tmp/zhujie-unit-test-userdata'

export const app = {
  /** @param name 需要查询的路径名 */
  getPath: (name: string): string => (name === 'userData' ? USER_DATA : `${USER_DATA}/${name}`),
  getName: (): string => 'zhujie',
  getVersion: (): string => '0.0.0-test',
  getAppPath: (): string => USER_DATA,
  isPackaged: false,
  /**
   * updates.ts 的 httpFetch 用它决定走 Electron 网络栈还是 Node fetch。
   * 返回 true 让测试统一走 net.fetch —— 那条路径可打桩，不会真的出网。
   */
  isReady: (): boolean => true,
  quit: (): void => {}
}

/** 屏幕信息：DPI 缩放固定 1，主屏 1920x1080，避免依赖真实显示器。 */
const PRIMARY_DISPLAY = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  scaleFactor: 1
}

export const screen = {
  getCursorScreenPoint: (): { x: number; y: number } => ({ x: 0, y: 0 }),
  getPrimaryDisplay: (): typeof PRIMARY_DISPLAY => PRIMARY_DISPLAY,
  getDisplayNearestPoint: (_point: { x: number; y: number }): typeof PRIMARY_DISPLAY =>
    PRIMARY_DISPLAY
}

/**
 * 记录型假窗口：不创建任何原生资源，只把「被调了什么」记下来供用例断言。
 *
 * 为什么不用真 BrowserWindow：单测跑在纯 Node 进程里，根本没有 Chromium；
 * 而且这里要断言的重点不是 Electron 的行为，是 windows.ts 自己的决策——
 * 例如 openPanel 的坐标夹取、hardenWindow 是否给三条导航事件都挂了守卫。
 *
 * 焦点窗口恒为 null：等价于「面板不是当前焦点窗口」。
 * handleMouseDown 的外点关闭分支因此会真正走 `abort + closePanel`，
 * 这正是 annotationFlow 用例要测的那条路径。
 */
export class BrowserWindow {
  /** 本进程创建过的全部假窗口，按创建顺序；每个用例开始前应调用 resetBrowserWindows()。 */
  static instances: BrowserWindow[] = []

  static getFocusedWindow(): BrowserWindow | null {
    return null
  }

  static getAllWindows(): BrowserWindow[] {
    return BrowserWindow.instances.filter((win) => !win.destroyed)
  }

  /**
   * webContents → 窗口 的反查表。真实 Electron 靠原生绑定实现，
   * 这里要求用例显式注册映射：没注册就返回 null，等价于「窗口已关闭」，
   * 正好覆盖 IPC 回调里 `?.minimize()` 的空值分支。
   */
  static fromWebContentsMap = new Map<unknown, BrowserWindow>()

  static fromWebContents(contents: unknown): BrowserWindow | null {
    return BrowserWindow.fromWebContentsMap.get(contents) ?? null
  }

  options: Record<string, unknown>
  destroyed = false
  visible = false
  alwaysOnTop: Array<{ flag: boolean; level?: string }> = []
  bounds = { x: 0, y: 0, width: 0, height: 0 }
  loaded: { kind: 'url' | 'file'; target: string } | null = null
  menuSet = false
  hasShadow: boolean | null = null
  /** 已注册的事件名 → 监听器，'once' 注册的也进这里（测试不区分一次性语义）。 */
  listeners = new Map<string, Array<(...args: unknown[]) => void>>()
  webContents

  constructor(options: Record<string, unknown> = {}) {
    this.options = options
    const rect = options['bounds'] as typeof this.bounds | undefined
    this.bounds = {
      x: (options['x'] as number) ?? rect?.x ?? 0,
      y: (options['y'] as number) ?? rect?.y ?? 0,
      width: (options['width'] as number) ?? 0,
      height: (options['height'] as number) ?? 0
    }
    this.webContents = {
      sent: [] as Array<{ channel: string; payload: unknown }>,
      listeners: this.listeners,
      setWindowOpenHandler: (handler: (details: { url: string }) => unknown): void => {
        this.webContents.windowOpenHandler = handler
      },
      windowOpenHandler: null as null | ((details: { url: string }) => unknown),
      send: (channel: string, payload?: unknown): void => {
        this.webContents.sent.push({ channel, payload })
      },
      getURL: (): string => this.loaded?.target ?? '',
      on: (event: string, listener: (...args: unknown[]) => void): void => {
        const list = this.listeners.get(event) ?? []
        list.push(listener)
        this.listeners.set(event, list)
      }
    }
    BrowserWindow.instances.push(this)
  }

  on(event: string, listener: (...args: unknown[]) => void): void {
    const list = this.listeners.get(event) ?? []
    list.push(listener)
    this.listeners.set(event, list)
  }

  once(event: string, listener: (...args: unknown[]) => void): void {
    this.on(event, listener)
  }

  /** 测试辅助：手动触发某个已注册事件。 */
  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(...args)
  }

  setAlwaysOnTop(flag: boolean, level?: string): void {
    this.alwaysOnTop.push({ flag, level })
  }

  setHasShadow(value: boolean): void {
    this.hasShadow = value
  }

  setMenu(_menu: unknown): void {
    this.menuSet = true
  }

  setBounds(bounds: typeof this.bounds): void {
    this.bounds = bounds
  }

  getBounds(): typeof this.bounds {
    return this.bounds
  }

  loadURL(url: string): Promise<void> {
    this.loaded = { kind: 'url', target: url }
    return Promise.resolve()
  }

  loadFile(file: string): Promise<void> {
    this.loaded = { kind: 'file', target: file }
    return Promise.resolve()
  }

  show(): void {
    this.visible = true
  }

  showInactive(): void {
    this.visible = true
  }

  focus(): void {}

  hide(): void {
    this.visible = false
  }

  minimized = false

  minimize(): void {
    this.minimized = true
  }

  moveTop(): void {}

  destroy(): void {
    this.destroyed = true
    this.visible = false
  }

  isDestroyed(): boolean {
    return this.destroyed
  }

  isVisible(): boolean {
    return this.visible
  }
}

/** 清空假窗口实例表。每个用例开头调用，避免上一个用例的窗口污染断言。 */
export function resetBrowserWindows(): void {
  BrowserWindow.instances = []
  BrowserWindow.fromWebContentsMap.clear()
}

/** 仅用于让 `src/main/projectConfirm.ts` 的静态 import 能链接通过；本文件不调用它。 */
export const dialog = {
  showMessageBox: async (): Promise<{ response: number }> => ({ response: 0 }),
  showMessageBoxSync: (): number => 0,
  /** 默认「用户点了取消」，需要选目录的用例自行替换这个函数。 */
  showOpenDialog: async (): Promise<{ canceled: boolean; filePaths: string[] }> => ({
    canceled: true,
    filePaths: []
  })
}

/**
 * updates.ts 用 net.fetch 拉更新清单。默认实现调用即抛 —— 单测绝不允许真的出网，
 * 一旦有人忘了打桩，宁可响亮失败也不要让用例偷偷跑一次真实请求。
 * 需要正常响应的用例用 stubNetFetch() 显式替换，结束时 restoreNetFetch() 恢复。
 */
export type NetFetch = (url: string, init?: unknown) => Promise<Response>
const DEFAULT_NET_FETCH: NetFetch = async (): Promise<never> => {
  throw new Error('net.fetch 未打桩：单测不应发起真实网络请求')
}
/** 模块加载时的全局 fetch，用于 restore —— 保证不会把宿主环境改坏。 */
const ORIGINAL_GLOBAL_FETCH = globalThis.fetch
export const net: { fetch: NetFetch } = { fetch: DEFAULT_NET_FETCH }

/** 替换 net.fetch，返回一个恢复函数（用例结束时调用）。 */
export function stubNetFetch(handler: NetFetch): () => void {
  net.fetch = handler
  // 必须同时打桩全局 fetch：updates.ts 的 httpFetch 在 net.fetch 抛错时会
  // **回退到 Node 的 fetch**。只打 net 的话，桩一抛错就会漏到真实网络，
  // 用例会变成「真的去问 GitHub 有没有新版本」——既慢又不可重复。
  globalThis.fetch = handler as unknown as typeof globalThis.fetch
  return restoreNetFetch
}

/** 把 net.fetch 与全局 fetch 都恢复原状。 */
export function restoreNetFetch(): void {
  net.fetch = DEFAULT_NET_FETCH
  globalThis.fetch = ORIGINAL_GLOBAL_FETCH
}

/**
 * windows.ts 静态 import 了 shell（用于把外链交给系统浏览器）。
 * 单测里记下所有调用，供用例断言「外链确实被交给系统、而不是在应用内导航」。
 */
export const shellCalls: string[] = []
export const shell = {
  openExternal: async (url: string): Promise<void> => {
    shellCalls.push(url)
  }
}

/** ipcRegistration 的 clipboard:write 会调它；记下来供用例断言写入内容。 */
export const clipboardWrites: string[] = []
export const clipboard = {
  writeText: (text: string): void => {
    clipboardWrites.push(text)
  }
}

/**
 * nativeImage.createFromPath 在测试机上必然读不到 resources/tray.png，
 * 因此固定返回 isEmpty() === true 的空图，让 windows.ts 走
 * `image = nativeImage.createEmpty()` 这条兜底分支。
 * resize 返回自身即可——Tray 构造不校验尺寸。
 */
/** 假 nativeImage 的最小形状（自引用 resize 需要显式类型，否则 TS7022）。 */
interface StubImage {
  isEmpty(): boolean
  resize(size: { width: number; height: number }): StubImage
}

const emptyImage: StubImage = {
  isEmpty: (): boolean => true,
  resize: (_size: { width: number; height: number }): StubImage => emptyImage
}
export const nativeImage = {
  createFromPath: (_path: string): StubImage => emptyImage,
  createEmpty: (): StubImage => emptyImage
}

/** Menu.buildFromTemplate 原样返回模板，用例可直接对模板条目断言文案与 checked 状态。 */
export const menu = {
  buildFromTemplate: (template: unknown[]): { template: unknown[] } => ({ template })
}

/**
 * Tray 只记录构造参数与事件监听，不创建任何原生资源。
 * getContextMenu() 用于断言 rebuild() 真的重设了菜单（右键刷新语言/开关状态那条路径）。
 */
export class Tray {
  image: unknown
  tooltip = ''
  contextMenu: unknown = null
  listeners = new Map<string, Array<() => void>>()

  constructor(image: unknown) {
    this.image = image
  }

  setToolTip(text: string): void {
    this.tooltip = text
  }

  setContextMenu(menu: unknown): void {
    this.contextMenu = menu
  }

  on(event: string, listener: () => void): void {
    const list = this.listeners.get(event) ?? []
    list.push(listener)
    this.listeners.set(event, list)
  }

  /** 测试辅助：手动触发某个已注册事件（如 'right-click'）。 */
  emit(event: string): void {
    for (const listener of this.listeners.get(event) ?? []) listener()
  }
}

/** windows.ts 只用到 Menu 的类型与 buildFromTemplate，单测里等价于上面的 menu 对象。 */
export const Menu = menu
