/**
 * `src/main/appBootstrapUpdatePrompt.ts`（更新提示）单元测试。
 *
 * 迁移自 appBootstrap.ts 前先确认 tests/appBootstrap.test.ts 的
 * 「createApp · 更新提示」已覆盖行为（可见走对话框、不可见走通知、
 * 同版本去重），那份测试现在继续作为装配层的回归契约；本文件针对
 * 提示模块本身补装配层测不到的分支：通知不支持、点击通知、确认下载。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createUpdatePrompt } from '../src/main/appBootstrapUpdatePrompt.ts'

type RecordWithClick = { title: string; body: string; shown: boolean; clickHandler: () => void }

/** 可变计数，避免闭包 getter 让断言读不懂数字从哪来。 */
interface Counts {
  downloads: number
  opens: number
}

function makeState(seed: {
  windowVisible?: boolean
  notificationSupported?: boolean
  dialogResponse?: number
} = {}) {
  const counts: Counts = { downloads: 0, opens: 0 }
  const notifications: Array<RecordWithClick> = []
  const dialogs: Array<{ window: unknown; options: Record<string, unknown> }> = []

  const context = {
    settingsWindow: () =>
      seed.windowVisible ? { isDestroyed: () => false, isVisible: () => true } : null,
    openSettings: () => {
      counts.opens += 1
    },
    download: () => {
      counts.downloads += 1
    },
    mt: (key: string, params?: Record<string, string | number>): string =>
      params ? key.replace(/\{(\w+)\}/g, (_m, name: string) => String(params[name] ?? '')) : key
  }

  const notificationFactory = function FakeNotification(
    this: unknown,
    options: { title: string; body: string }
  ) {
    const record: RecordWithClick = { ...options, shown: false, clickHandler: () => undefined }
    notifications.push(record)
    return {
      on: (_event: string, listener: () => void) => {
        record.clickHandler = listener
      },
      show: () => {
        record.shown = true
      }
    }
  } as never

  // 与 tests/appBootstrap.test.ts 同样的手法：普通函数在运行时可以被 new，
  // 类型上用 as never 绕过「构造签名」的形状检查；isSupported 挂在函数对象上。
  const ui = {
    dialog: {
      showMessageBox: async (window: unknown, options: Record<string, unknown>) => {
        dialogs.push({ window, options })
        return { response: seed.dialogResponse ?? 1 }
      }
    },
    notification: notificationFactory as never as {
      new (options: { title: string; body: string }): {
        on(event: string, listener: () => void): void
        show(): void
      }
      isSupported(): boolean
    }
  }
  ;(ui.notification as unknown as { isSupported(): boolean }).isSupported = () =>
    seed.notificationSupported ?? true

  return { context, ui, notifications, dialogs, counts }
}

describe('createUpdatePrompt · 通知分支（设置窗口不可见）', () => {
  test('发系统通知，标题带版本号，不弹对话框', () => {
    const h = makeState({ windowVisible: false })
    createUpdatePrompt(h.context, h.ui)('0.1.50')
    assert.equal(h.notifications.length, 1)
    assert.match(h.notifications[0].title, /0\.1\.50/)
    assert.equal(h.notifications[0].shown, true)
    assert.equal(h.dialogs.length, 0)
    assert.equal(h.counts.downloads, 0)
  })

  test('点击通知会打开设置窗口', () => {
    const h = makeState({ windowVisible: false })
    createUpdatePrompt(h.context, h.ui)('0.1.50')
    h.notifications[0].clickHandler()
    assert.equal(h.counts.opens, 1)
  })

  test('通知不支持时静默返回，不弹对话框也不崩', () => {
    const h = makeState({ windowVisible: false, notificationSupported: false })
    assert.doesNotThrow(() => createUpdatePrompt(h.context, h.ui)('0.1.50'))
    assert.equal(h.notifications.length, 0)
    assert.equal(h.dialogs.length, 0)
    assert.equal(h.counts.downloads, 0)
  })

  test('同一版本只提示一次，不同版本会再次提示', () => {
    const h = makeState({ windowVisible: false })
    const prompt = createUpdatePrompt(h.context, h.ui)
    prompt('0.1.50')
    prompt('0.1.50')
    assert.equal(h.notifications.length, 1)
    prompt('0.1.51')
    assert.equal(h.notifications.length, 2)
  })
})

describe('createUpdatePrompt · 对话框分支（设置窗口可见）', () => {
  test('弹对话框带下载/稍后按钮，不发通知', async () => {
    const h = makeState({ windowVisible: true })
    createUpdatePrompt(h.context, h.ui)('0.1.50')
    assert.equal(h.notifications.length, 0)
    await Promise.resolve()
    assert.equal(h.dialogs.length, 1)
    assert.deepEqual(h.dialogs[0].options['buttons'], ['下载更新', '稍后'])
    assert.equal(h.dialogs[0].options['defaultId'], 0)
    assert.equal(h.dialogs[0].options['cancelId'], 1)
  })

  test('对话框确认（response=0）触发下载；选稍后不触发', async () => {
    const confirmState = makeState({ windowVisible: true, dialogResponse: 0 })
    createUpdatePrompt(confirmState.context, confirmState.ui)('0.1.50')
    await Promise.resolve()
    assert.equal(confirmState.counts.downloads, 1)

    const cancelState = makeState({ windowVisible: true, dialogResponse: 1 })
    createUpdatePrompt(cancelState.context, cancelState.ui)('0.1.50')
    await Promise.resolve()
    assert.equal(cancelState.counts.downloads, 0)
  })
})

describe('createUpdatePrompt · 去重边界', () => {
  test('不同实例的去重互不影响（工厂闭包私有）', () => {
    const a = makeState({ windowVisible: false })
    const b = makeState({ windowVisible: false })
    createUpdatePrompt(a.context, a.ui)('0.1.50')
    createUpdatePrompt(b.context, b.ui)('0.1.50')
    assert.equal(a.notifications.length, 1)
    assert.equal(b.notifications.length, 1)
  })
})
