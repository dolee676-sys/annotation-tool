import assert from 'node:assert/strict'
import test from 'node:test'
import type { IpcMainInvokeEvent } from 'electron'
import { registerWindowIpcCore } from '../src/main/ipcWindowCore.ts'
import type { IpcHandle } from '../src/main/ipcTypes.ts'
import type { WebContents } from 'electron'
import { installModuleResolveHooks } from './helpers/moduleResolveHooks.ts'
import { BrowserWindow, dialog, resetBrowserWindows } from './helpers/electronStub.ts'

test('窗口 IPC 转发选择目录、最小化、隐藏和退出', async () => {
  const channels: string[] = []
  const listeners = new Map<string, (event: IpcMainInvokeEvent, ...args: any[]) => unknown>()
  const handle = ((channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown) => {
    channels.push(channel)
    listeners.set(channel, listener)
  }) as IpcHandle
  const calls: string[] = []
  const sender = { id: 7 } as WebContents
  registerWindowIpcCore(handle, {
    pickFolder: async () => {
      calls.push('pick')
      return 'C:/chosen'
    },
    minimize: (target) => calls.push(`min:${target.id}`),
    hide: (target) => calls.push(`hide:${target.id}`),
    quit: () => calls.push('quit')
  })
  const invoke = (channel: string): unknown => {
    const listener = listeners.get(channel)
    if (!listener) throw new Error(`missing ${channel}`)
    return listener({ sender } as IpcMainInvokeEvent)
  }
  assert.deepEqual(channels, ['project:pick-folder', 'window:minimize', 'window:hide', 'window:quit'])
  assert.equal(await invoke('project:pick-folder'), 'C:/chosen')
  assert.equal(invoke('window:minimize'), true)
  assert.equal(invoke('window:hide'), true)
  assert.equal(invoke('window:quit'), true)
  assert.deepEqual(calls, ['pick', 'min:7', 'hide:7', 'quit'])
})

// ── 以下测外层 ipcWindow.ts ────────────────────────────────────────────────
// 上面的用例只验证「Core 把四个回调接对了」。外层还要负责把 electron 的真实能力
// 喂进去：选目录得走 dialog.showOpenDialog，最小化/隐藏得按 sender 反查窗口。
// 这层接错的表现是「按钮点了没反应」，而不会报错 —— 必须单独测。

installModuleResolveHooks()
const { registerWindowIpc } = await import('../src/main/ipcWindow.ts')

type AnyListener = (event: unknown, ...args: unknown[]) => unknown

/** 用收集式 handle 拿到 registerWindowIpc 注册的处理函数。 */
function collectWindowHandlers(quit: () => void): {
  channels: string[]
  call: (channel: string, event?: unknown) => Promise<unknown>
} {
  const handlers = new Map<string, AnyListener>()
  const channels: string[] = []
  registerWindowIpc((channel, listener) => {
    channels.push(channel)
    handlers.set(channel, listener as AnyListener)
  }, quit)

  return {
    channels,
    call: async (channel: string, event: unknown = {}): Promise<unknown> => {
      const listener = handlers.get(channel)
      assert.ok(listener, `通道 ${channel} 没有注册`)
      return await listener(event)
    }
  }
}

const originalShowOpenDialog = dialog.showOpenDialog

test('外层注册同样四个通道', () => {
  resetBrowserWindows()
  const { channels } = collectWindowHandlers(() => {})
  assert.deepEqual(channels.sort(), [
    'project:pick-folder',
    'window:hide',
    'window:minimize',
    'window:quit'
  ])
})

test('选目录：用户选中时拿到真实路径', async () => {
  resetBrowserWindows()
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ['D:\\projects\\demo'] })
  const { call } = collectWindowHandlers(() => {})
  assert.equal(await call('project:pick-folder'), 'D:\\projects\\demo')
  dialog.showOpenDialog = originalShowOpenDialog
})

test('选目录：用户取消时返回空串，不是 undefined', async () => {
  resetBrowserWindows()
  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: ['D:\\ignored'] })
  const { call } = collectWindowHandlers(() => {})
  assert.equal(await call('project:pick-folder'), '')
  dialog.showOpenDialog = originalShowOpenDialog
})

test('最小化：按 sender 反查到窗口并真的最小化', async () => {
  resetBrowserWindows()
  const { call } = collectWindowHandlers(() => {})
  const window = new BrowserWindow({})
  const sender = {}
  BrowserWindow.fromWebContentsMap.set(sender, window)

  assert.equal(await call('window:minimize', { sender }), true)
  assert.equal(window.minimized, true)
})

test('最小化：sender 找不到窗口时静默返回（面板已关闭的竞态）', async () => {
  resetBrowserWindows()
  const { call } = collectWindowHandlers(() => {})
  assert.equal(await call('window:minimize', { sender: {} }), true)
})

test('隐藏：隐藏而不是销毁窗口', async () => {
  resetBrowserWindows()
  const { call } = collectWindowHandlers(() => {})
  const window = new BrowserWindow({})
  window.show()
  const sender = {}
  BrowserWindow.fromWebContentsMap.set(sender, window)

  await call('window:hide', { sender })
  assert.equal(window.isVisible(), false)
  assert.equal(window.isDestroyed(), false)
})

test('隐藏：sender 找不到窗口时静默返回', async () => {
  resetBrowserWindows()
  const { call } = collectWindowHandlers(() => {})
  assert.equal(await call('window:hide', { sender: {} }), true)
})

test('退出：调用传入的 quit 回调', async () => {
  resetBrowserWindows()
  let quits = 0
  const { call } = collectWindowHandlers(() => {
    quits += 1
  })
  assert.equal(await call('window:quit', {}), true)
  assert.equal(quits, 1)
})
