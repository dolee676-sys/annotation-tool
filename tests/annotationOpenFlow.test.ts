import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import {
  openAnnotationFromChipWith,
  type OpenAnnotationDeps,
  type OpenAnnotationSelection
} from '../src/main/annotationOpenFlow.ts'
import { panelSession } from '../src/main/panelSession.ts'
import { resetPanelSession } from './helpers/session.ts'
import type { PanelModelOption } from '../src/shared/types.ts'
import type { SettingsStore, StoredProvider } from '../src/main/settings.ts'
import type { WindowManager } from '../src/main/windows.ts'

const selection = (overrides: Partial<OpenAnnotationSelection> = {}): OpenAnnotationSelection => ({
  text: '需要解释的选中文字',
  programName: 'Chrome',
  anchor: { x: 300, y: 200 },
  contextPoint: { x: 100, y: 100 },
  preferAbove: false,
  ...overrides
})

const provider = (overrides: Partial<StoredProvider> = {}): StoredProvider => ({
  id: 'p',
  name: 'P',
  kind: 'openai',
  baseUrl: 'https://api.example.com',
  models: ['m'],
  builtin: false,
  priceIn: 0,
  priceOut: 0,
  ...overrides
})

interface HarnessOptions {
  active?: OpenAnnotationSelection | null
  provider?: StoredProvider | undefined
  settings?: Partial<Record<string, unknown>>
  context?: OpenAnnotationDeps['getSelectionContext']
  title?: OpenAnnotationDeps['getWindowTitle']
  ide?: OpenAnnotationDeps['readIdeContext']
  isIde?: boolean
}

function setup(options: HarnessOptions = {}) {
  const calls: string[] = []
  const logs: Array<Record<string, unknown>> = []
  const panel = {
    on: (event: string, handler: () => void) => {
      calls.push(`on:${event}`)
      panel.closed = handler
    },
    closed: null as null | (() => void)
  }
  let providerValue = 'provider' in options ? options.provider : provider()
  let settingsValue = {
    useContext: true,
    contextChars: 400,
    defaultProviderId: 'p',
    defaultModel: 'm',
    answerDepth: 'standard',
    domainMode: 'general',
    autoDomainByApp: true,
    localOnly: false,
    currentProjectPath: 'C:/project',
    ...options.settings
  }
  const settings = {
    get: () => {
      settingsValue = { ...settingsValue }
      return settingsValue
    },
    getProvider: (id: string) =>
      id === providerValue?.id || id === 'ollama' ? providerValue : undefined
  } as unknown as SettingsStore
  const windows = {
    openSettings: () => calls.push('settings'),
    openPanel: () => {
      calls.push('openPanel')
      return panel
    },
    bringPanelToFront: () => calls.push('front'),
    focusPanel: () => calls.push('focus'),
    sendPanel: (channel: string, payload: unknown) => {
      calls.push(`${channel}:${JSON.stringify(payload)}`)
    }
  } as unknown as WindowManager
  const deps: OpenAnnotationDeps = {
    settings,
    windows,
    uiLocale: () => 'zh-CN',
    newConversationId: () => 'c1',
    isSelftest: false,
    getActiveSelection: () =>
      'active' in options ? (options.active ?? null) : selection(),
    hideChip: () => calls.push('hideChip'),
    buildModelOptions: (providerId, model) =>
      [{ providerId, providerName: 'P', model }] as PanelModelOption[],
    startAnnotation: async () => {
      calls.push('start')
    },
    toScreenPoint: (point) => ({ x: point.x + 1, y: point.y + 2 }),
    getWindowTitle: options.title ?? (async () => 'IDEA - project'),
    getSelectionContext:
      options.context ??
      (async () => ({
        ok: true,
        text: '上下文里的需要解释的选中文字，还有前后文',
        selected: '需要解释的选中文字',
        method: 'selection' as const
      })),
    readIdeContext: options.ide ?? (async () => null),
    isIdeProgram: () => options.isIde ?? false,
    logContext: (entry) => logs.push(entry as unknown as Record<string, unknown>),
    sleep: async () => {
      calls.push('sleep')
    }
  }
  return { deps, calls, logs, panel }
}

// panelSession 是模块级单例（见 src/main/panelSession.ts 末尾的 export const），
// 同一个测试文件内的用例共享它。每个用例前清空，保证用例之间不互相携带会话状态，
// 也让本文件在「单进程、关闭 per-file 隔离」的模式下依然可独立通过。
beforeEach(() => {
  resetPanelSession()
})

test('没有选区、没有服务商或模型时只收起小框并打开设置', async () => {
  const empty = setup({ active: null })
  await openAnnotationFromChipWith(empty.deps, 'annotate')
  assert.equal(empty.calls.length, 0)

  const noProvider = setup({ provider: undefined })
  await openAnnotationFromChipWith(noProvider.deps, 'annotate')
  assert.deepEqual(noProvider.calls, ['settings', 'hideChip'])

  const noModel = setup({ provider: provider({ models: [] }), settings: { defaultModel: '' } })
  await openAnnotationFromChipWith(noModel.deps, 'annotate')
  assert.deepEqual(noModel.calls, ['settings', 'hideChip'])
})

test('关闭上下文时立即打开面板并准备初始状态', async () => {
  const { deps, calls } = setup({ settings: { useContext: false } })
  await openAnnotationFromChipWith(deps, 'ask')
  assert.deepEqual(calls, ['openPanel', 'on:closed', 'hideChip'])
  const active = panelSession.getActive()
  assert.equal(active?.mode, 'ask')
  assert.equal(active?.conversationId, 'c1')
  assert.equal(active?.context, undefined)
  assert.equal(active?.contextPending, false)
  assert.equal(active?.focusedOnce, true)
  assert.equal(panelSession.getPending()?.contextEnabled, false)
})

test('上下文匹配后写入面板、记录日志并可启动注解', async () => {
  let resolveContext!: (value: unknown) => void
  const promise = new Promise<unknown>((resolve) => {
    resolveContext = resolve
  })
  const { deps, calls, logs } = setup({
    context: () => promise as never
  })
  const opening = openAnnotationFromChipWith(deps, 'annotate')
  const active = panelSession.getActive()
  assert.equal(active?.contextPending, true)
  active!.started = true
  resolveContext({
    ok: true,
    text: '上下文里的需要解释的选中文字，还有前后文',
    selected: '需要解释的选中文字',
    method: 'selection'
  })
  await opening

  assert.equal(active?.contextPending, false)
  assert.match(active?.context ?? '', /上下文/)
  assert.equal(active?.focusedOnce, true)
  assert.equal(logs.length, 1)
  assert.equal(logs[0].ok, true)
  assert.ok(calls.includes('start'))
  assert.ok(calls.some((item) => item.startsWith('panel:context:')))
})

test('上下文与选区不匹配时不注入，IDE 兜底第一次失败会聚焦后重试', async () => {
  let reads = 0
  const { deps, calls, logs } = setup({
    isIde: true,
    title: async () => 'IDEA - project',
    context: async () => ({
      ok: false,
      error: 'ide-file-fallback',
      windowTitle: 'IDEA - project'
    }),
    ide: async () => {
      reads += 1
      return reads === 1 ? null : { text: '磁盘里的上下文', path: 'C:/project/A.java' }
    }
  })
  await openAnnotationFromChipWith(deps, 'annotate')
  const active = panelSession.getActive()
  assert.equal(active?.context, '磁盘里的上下文')
  assert.equal(active?.ideFilePath, 'C:/project/A.java')
  assert.equal(reads, 2)
  assert.ok(calls.includes('front'))
  assert.ok(calls.includes('focus'))
  assert.ok(calls.includes('sleep'))
  assert.equal(logs[0].method, 'ide-file')
})

test('面板已被新选择替换时，旧上下文结果直接丢弃', async () => {
  let resolveContext!: (value: unknown) => void
  const promise = new Promise<unknown>((resolve) => {
    resolveContext = resolve
  })
  const { deps, calls, logs } = setup({ context: () => promise as never })
  const opening = openAnnotationFromChipWith(deps, 'annotate')
  const old = panelSession.getActive()
  // old 为 null 时 `{ ...null }` 会静默降级成 {} 而不抛错，于是「根本没注册活动会话」
  // 这种回归也会让本用例通过。先断言存在，堵掉这条假绿路径。
  assert.ok(old, '打开面板后必须已经注册活动会话')
  panelSession.setActive({ ...old!, conversationId: 'newer' })
  resolveContext({
    ok: true,
    text: '需要解释的选中文字',
    selected: '需要解释的选中文字'
  })
  await opening
  assert.equal(logs.length, 0)
  assert.equal(calls.includes('front'), false)
})

test('开启按应用自动切换时，IDE 用编程模式、其他应用用通用模式', async () => {
  const ide = setup({
    isIde: true,
    settings: { autoDomainByApp: true, domainMode: 'general' }
  })
  await openAnnotationFromChipWith(ide.deps, 'annotate')
  assert.equal(panelSession.getActive()?.domain, 'programming')

  resetPanelSession()

  const other = setup({
    isIde: false,
    settings: { autoDomainByApp: true, domainMode: 'programming' }
  })
  await openAnnotationFromChipWith(other.deps, 'annotate')
  assert.equal(panelSession.getActive()?.domain, 'general')
})

test('关闭自动切换时沿用全局 domainMode', async () => {
  const ide = setup({
    isIde: true,
    settings: { autoDomainByApp: false, domainMode: 'general' }
  })
  await openAnnotationFromChipWith(ide.deps, 'annotate')
  assert.equal(panelSession.getActive()?.domain, 'general')
})
