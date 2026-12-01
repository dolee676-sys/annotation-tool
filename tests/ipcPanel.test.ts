import assert from 'node:assert/strict'
import test from 'node:test'
import type { IpcMainInvokeEvent } from 'electron'
import { registerPanelIpc, type PanelIpcDeps } from '../src/main/ipcPanel.ts'
import type { IpcHandle } from '../src/main/ipcTypes.ts'

function fakeIpc() {
  const channels: string[] = []
  const listeners = new Map<string, (event: IpcMainInvokeEvent, ...args: any[]) => unknown>()
  const handle = ((channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown) => {
    channels.push(channel)
    listeners.set(channel, listener)
  }) as IpcHandle
  const invoke = (channel: string, ...args: unknown[]): unknown => {
    const listener = listeners.get(channel)
    if (!listener) throw new Error(`missing ${channel}`)
    return listener({} as IpcMainInvokeEvent, ...args)
  }
  return { channels, handle, invoke }
}

function setup() {
  const calls: string[] = []
  let askArgs: unknown[] = []
  let switchArgs: unknown[] = []
  let previewArgs: unknown
  const deps: PanelIpcDeps = {
    uiLocale: () => 'zh-CN',
    openFromChip: async (mode) => {
      calls.push(`open:${mode}`)
    },
    panelReady: () => {
      calls.push('ready')
      return true
    },
    abortActive: () => calls.push('abort'),
    closePanel: () => calls.push('close'),
    regenerate: () => {
      calls.push('regen')
      return true
    },
    setDepth: (depth) => {
      calls.push(`depth:${depth}`)
      return true
    },
    setDomain: (domain) => {
      calls.push(`domain:${domain}`)
      return true
    },
    setFullDiagnosis: (enabled) => {
      calls.push(`full:${enabled}`)
      return true
    },
    setLightCheck: (enabled) => {
      calls.push(`light:${enabled}`)
      return true
    },
    ask: async (question, files, replaceLast) => {
      askArgs = [question, files, replaceLast]
      return true
    },
    toggleFavorite: () => ({ ok: true, favorited: true }),
    setPinned: (pinned) => calls.push(`pin:${pinned}`),
    switchModel: (providerId, model) => {
      switchArgs = [providerId, model]
      return true
    },
    openSettings: () => calls.push('settings'),
    previewProject: async (payload) => {
      previewArgs = payload
      return { files: 1 }
    }
  }
  const ipc = fakeIpc()
  registerPanelIpc(ipc.handle, deps)
  return { ipc, calls, getAsk: () => askArgs, getSwitch: () => switchArgs, getPreview: () => previewArgs }
}

test('面板 IPC 全量注册并转发参数', async () => {
  const { ipc, calls, getAsk, getSwitch, getPreview } = setup()
  assert.equal(ipc.channels.length, 15)
  assert.equal(ipc.invoke('chip:locale'), 'zh-CN')
  await ipc.invoke('chip:click', 'ask')
  await ipc.invoke('chip:click', 'other')
  assert.equal(ipc.invoke('panel:ready'), true)
  assert.equal(ipc.invoke('panel:close'), true)
  assert.equal(ipc.invoke('panel:regenerate'), true)
  assert.equal(ipc.invoke('panel:set-depth', 'brief'), true)
  assert.equal(ipc.invoke('panel:set-domain', 'programming'), true)
  assert.equal(ipc.invoke('panel:set-full-diagnosis', true), true)
  assert.equal(ipc.invoke('panel:set-light-check', true), true)
  assert.equal(
    await ipc.invoke('panel:ask', {
      question: '  问题  ',
      files: ['a.ts'],
      replaceLast: true
    }),
    true
  )
  assert.deepEqual(getAsk(), ['  问题  ', ['a.ts'], true])
  assert.deepEqual(ipc.invoke('panel:favorite'), { ok: true, favorited: true })
  assert.equal(ipc.invoke('panel:pin', 1), true)
  assert.equal(ipc.invoke('panel:switch-model', { providerId: 'p', model: 'm' }), true)
  assert.deepEqual(getSwitch(), ['p', 'm'])
  assert.equal(ipc.invoke('panel:open-settings'), true)
  const preview = { currentPath: 'C:/a', referencePath: 'C:/b' }
  assert.deepEqual(await ipc.invoke('project:preview', preview), { files: 1 })
  assert.deepEqual(getPreview(), preview)
  assert.deepEqual(calls, [
    'open:ask',
    'open:annotate',
    'ready',
    'abort',
    'close',
    'regen',
    'depth:brief',
    'domain:programming',
    'full:true',
    'light:true',
    'pin:true',
    'settings'
  ])
})

test('panel:ask 支持纯文本并拒绝无效对象', async () => {
  const { ipc, getAsk } = setup()
  await ipc.invoke('panel:ask', ' 直接提问 ')
  assert.deepEqual(getAsk(), [' 直接提问 ', [], false])
  await ipc.invoke('panel:ask', null)
  assert.deepEqual(getAsk(), ['', [], false])
})
