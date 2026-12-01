/**
 * `annotationFlow.ts` 测试用的假 deps。
 *
 * 为什么单独抽一个文件：`initAnnotationFlow(deps)` 收 7 个依赖（settings / usage /
 * history / favorites / windows / uiLocale / broadcastState），每个用例都要重新 init
 * 一次以隔离单例状态（详见 tests/annotationFlow.test.ts 的坑 1 说明）。
 * 把「造一份带 spy 的 deps + 会话对象」的样板代码集中在这里，
 * 用例里只剩断言，读起来才是行为而不是脚手架。
 *
 * 所有假实现都只用 `as unknown as XxxStore` 的窄化，**不修改生产代码**，
 * 也不伪造生产行为：只记录被调用的东西，不替生产逻辑做决定。
 */
import type { FlowDeps } from '../../src/main/annotationFlow.ts'
import type { ActiveAnnotation, ConversationTurn } from '../../src/main/panelState.ts'
import type { FavoriteStore } from '../../src/main/favorites.ts'
import type { HistoryStore } from '../../src/main/history.ts'
import type { SettingsStore, StoredProvider, StoredSettings } from '../../src/main/settings.ts'
import type { UsageStore } from '../../src/main/usage.ts'
import type { WindowManager } from '../../src/main/windows.ts'
import type { Locale } from '../../src/shared/i18n.ts'
import type { PanelInit, SettingsPatch, SettingsView } from '../../src/shared/types.ts'
import { createDefaultSettingsView } from '../../src/shared/settingsSchema.ts'

/** 矩形，等价 Electron.Rectangle 里我们用到的那部分。 */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** 面板窗口的假实现：只实现 handleMouseDown 读取的那几个方法。 */
export interface FakePanelWindow {
  destroyed: boolean
  visible: boolean
  bounds: Rect
  isDestroyed(): boolean
  isVisible(): boolean
  getBounds(): Rect
}

/** 一条 `windows.sendPanel` 调用记录。 */
export interface FlowEvent {
  channel: string
  payload: unknown
}

/** 假 WindowManager：记录所有对外动作，供断言「有没有真的派发」。 */
export interface FakeWindows {
  panel: FakePanelWindow | null
  chip: null
  settings: { webContents: { send: (channel: string, payload?: unknown) => void } } | null
  /** 面板事件流水，按调用顺序。 */
  events: FlowEvent[]
  /** 设置窗 webContents.send 的调用记录。 */
  settingsMessages: FlowEvent[]
  closePanelCalls: number
  hideChipCalls: number
  showChipCalls: number
  chipBoundsValue: Rect | null
  sendPanel(channel: string, payload?: unknown): void
  chipBounds(): Rect | null
  closePanel(): void
  hideChip(): void
  showChip(x: number, y: number): void
}

/** 一个用例拿到的全部外部依赖与 spy。 */
export interface Harness {
  deps: FlowDeps
  windows: FakeWindows
  /** settings 当前值与 update 调用记录（switchPanelModel 会写默认模型）。 */
  settingsState: StoredSettings
  settingsUpdates: SettingsPatch[]
  favoritesCalls: string[]
  /** broadcastState 被调用的次数。 */
  broadcastCount(): number
  /** 已发生的面板事件名列表，便于断言「什么都没发」。 */
  channels(): string[]
  /** 取某个 channel 的所有 payload。 */
  payloadsOf(channel: string): unknown[]
}

/** 造一个结构完整的 ActiveAnnotation，只需要覆写关心的字段。 */
export function createActiveAnnotation(
  overrides: Partial<ActiveAnnotation> = {}
): ActiveAnnotation {
  return {
    mode: 'annotate',
    conversationId: 'conv-test',
    question: undefined,
    context: '上下文：被选中的文字出现在一段代码里',
    contextFull: '上下文：被选中的文字出现在一段代码里',
    text: '被选中的文字',
    programName: 'chrome.exe',
    providerId: 'p',
    model: 'm',
    depth: 'standard',
    domain: 'general',
    runId: 0,
    started: true,
    pending: false,
    diagnosing: false,
    lightCheck: false,
    fullCheck: false,
    pinned: false,
    focusedOnce: true,
    panelOpenedAt: Date.now() - 5000,
    contextPending: false,
    turns: [],
    lastQuestion: undefined,
    lastAttachments: [],
    controller: null,
    diagnosisController: null,
    ...overrides
  }
}

/** 一轮已完成的对话，用于验证 abort 不清掉已有回答。 */
export function createTurn(overrides: Partial<ConversationTurn> = {}): ConversationTurn {
  return {
    id: 'turn-1',
    question: '上一问',
    answer: '上一答',
    providerName: '本地模型',
    model: 'm',
    totalTokens: 12,
    cost: 0,
    ...overrides
  }
}

/** 造一个 provider。默认指向云端地址（与 localOnly 组合会命中「仅本机」守卫）。 */
export function createProvider(overrides: Partial<StoredProvider> = {}): StoredProvider {
  return {
    id: 'p',
    name: '本地模型',
    kind: 'openai',
    baseUrl: 'https://api.example.com/v1',
    models: ['m'],
    builtin: false,
    priceIn: 0,
    priceOut: 0,
    ...overrides
  }
}

/** 造一个面板窗口。 */
export function createPanelWindow(overrides: Partial<FakePanelWindow> = {}): FakePanelWindow {
  const state = {
    destroyed: false,
    visible: true,
    bounds: { x: 100, y: 100, width: 320, height: 400 },
    ...overrides
  }
  return {
    ...state,
    isDestroyed: (): boolean => state.destroyed,
    isVisible: (): boolean => state.visible,
    getBounds: (): Rect => state.bounds
  }
}

/** createHarness 的可选项：全部有默认值，用例只写关心的那几项。 */
export interface HarnessOptions {
  /** 可用的模型服务；默认空数组（等价「还没配模型」，流水线会在校验阶段停下，不发网络请求）。 */
  providers?: StoredProvider[]
  /** 覆盖设置项。 */
  settings?: Partial<SettingsView>
  /** panelSession 里的待处理初始化负载。 */
  pending?: PanelInit | null
  /** windows.panel，默认 null（没有面板窗口）。 */
  panel?: FakePanelWindow | null
  /** windows.chipBounds() 的返回值，默认 null（小框未显示）。 */
  chipBounds?: Rect | null
}

/**
 * 造一份全新的 deps + spy。
 *
 * 注意：默认 `providers: []`，因此任何「真的派发出去」的请求都会在
 * runAnnotationPipeline 的 `validateAnnotationRequest` 处以 `'provider'` 停下，
 * 只发 `panel:reset` + `panel:error` 就返回——测试里不会有任何真实网络调用。
 */
export function createHarness(options: HarnessOptions = {}): Harness {
  const providers = options.providers ?? []
  const settingsState: StoredSettings = {
    ...createDefaultSettingsView(),
    ...options.settings,
    promptStandardVersion: 0,
    providers
  }
  const settingsUpdates: SettingsPatch[] = []
  const favoritesCalls: string[] = []
  let broadcasts = 0

  const settingsStore = {
    get: (): StoredSettings => settingsState,
    getProvider: (id: string): StoredProvider | undefined =>
      settingsState.providers.find((provider) => provider.id === id),
    getProvidersView: () =>
      settingsState.providers.map((provider) => ({
        id: provider.id,
        name: provider.name,
        kind: provider.kind,
        baseUrl: provider.baseUrl,
        models: provider.models,
        hasKey: Boolean(provider.keyEnc),
        builtin: provider.builtin,
        presetId: provider.presetId,
        priceIn: provider.priceIn,
        priceOut: provider.priceOut
      })),
    apiKey: (): string => 'sk-test',
    update: (patch: SettingsPatch): StoredSettings => {
      settingsUpdates.push(patch)
      Object.assign(settingsState, patch)
      return settingsState
    }
  } as unknown as SettingsStore

  const events: FlowEvent[] = []
  const settingsMessages: FlowEvent[] = []
  const windows: FakeWindows = {
    panel: options.panel ?? null,
    chip: null,
    settings: {
      webContents: {
        send: (channel: string, payload?: unknown): void => {
          settingsMessages.push({ channel, payload })
        }
      }
    },
    events,
    settingsMessages,
    closePanelCalls: 0,
    hideChipCalls: 0,
    showChipCalls: 0,
    chipBoundsValue: options.chipBounds ?? null,
    sendPanel: (channel: string, payload?: unknown): void => {
      events.push({ channel, payload })
    },
    chipBounds: (): Rect | null => windows.chipBoundsValue,
    closePanel: (): void => {
      windows.closePanelCalls += 1
    },
    hideChip: (): void => {
      windows.hideChipCalls += 1
    },
    showChip: (): void => {
      windows.showChipCalls += 1
    }
  }

  const favorites = {
    list: (): [] => [],
    add: (): void => {
      favoritesCalls.push('add')
    },
    remove: (): void => {
      favoritesCalls.push('remove')
    },
    writeTitle: (): void => {
      favoritesCalls.push('writeTitle')
    }
  } as unknown as FavoriteStore

  const history = {
    newId: (): string => 'conv-test',
    append: (): void => {}
  } as unknown as HistoryStore

  const usage = {
    append: (): void => {}
  } as unknown as UsageStore

  const deps: FlowDeps = {
    settings: settingsStore,
    usage,
    history,
    favorites,
    windows: windows as unknown as WindowManager,
    uiLocale: (): Locale => 'zh-CN',
    broadcastState: (): void => {
      broadcasts += 1
    }
  }

  return {
    deps,
    windows,
    settingsState,
    settingsUpdates,
    favoritesCalls,
    broadcastCount: (): number => broadcasts,
    channels: (): string[] => events.map((event) => event.channel),
    payloadsOf: (channel: string): unknown[] =>
      events.filter((event) => event.channel === channel).map((event) => event.payload)
  }
}

/** 造一个只统计 abort 次数的 AbortController 替身。 */
export function createAbortSpy(): { controller: AbortController; aborted(): number } {
  let count = 0
  const controller = {
    signal: { aborted: false } as unknown as AbortSignal,
    abort: (): void => {
      count += 1
    }
  } as unknown as AbortController
  return { controller, aborted: (): number => count }
}

/** 让挂起的 Promise 链跑完（面板开跑是 `void startAnnotation()` 的 fire-and-forget）。 */
export function flushAsync(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
