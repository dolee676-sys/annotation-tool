import assert from 'node:assert/strict'
import test from 'node:test'
import { registerDataIpc } from '../src/main/ipcData.ts'
import { registerProviderIpc } from '../src/main/ipcProviders.ts'
import type { FavoriteStore } from '../src/main/favorites.ts'
import type { HistoryStore } from '../src/main/history.ts'
import type { SettingsStore } from '../src/main/settings.ts'
import type { UsageStore } from '../src/main/usage.ts'
import type { IpcMainInvokeEvent } from 'electron'
import type { IpcHandle } from '../src/main/ipcTypes.ts'

function fakeIpc(): {
  channels: string[]
  handle: IpcHandle
  invoke: (channel: string, ...args: unknown[]) => unknown
} {
  const channels: string[] = []
  const listeners = new Map<string, (event: IpcMainInvokeEvent, ...args: any[]) => unknown>()
  return {
    channels,
    handle: ((channel, listener) => {
      listeners.set(channel, listener)
      channels.push(channel)
    }) as IpcHandle,
    invoke: (channel, ...args) => {
      const listener = listeners.get(channel)
      if (!listener) throw new Error(`missing channel ${channel}`)
      return listener({} as IpcMainInvokeEvent, ...args)
    }
  }
}

test('数据 IPC 注册完整并保留历史/收藏失败语义', async () => {
  const ipc = fakeIpc()
  const notifications: string[] = []
  const history = {
    list: () => Array.from({ length: 10 }, (_, index) => ({ id: String(index) })),
    listSummaries: () => [],
    loadFailed: () => false,
    remove: () => false,
    clear: () => true,
    get: () => undefined
  } as unknown as HistoryStore
  const favorites = {
    list: () => [],
    loadFailed: () => false,
    remove: () => true,
    clear: () => true
  } as unknown as FavoriteStore
  const usage = {
    loadFailed: () => false,
    summary: () => ({ total: 0 }),
    clear: () => {}
  } as unknown as UsageStore
  registerDataIpc(ipc.handle, {
    history,
    favorites,
    usage,
    settings: {} as SettingsStore,
    mt: (key) => key,
    notifySettings: (channel) => notifications.push(channel)
  })

  assert.equal(ipc.channels.length, 11)
  assert.throws(() => ipc.invoke('history:delete', '1'), /删除历史记录写入磁盘失败/)
  assert.deepEqual(ipc.invoke('favorites:toggle-history', 'missing'), {
    ok: false,
    favorited: false,
    error: '这条历史记录不存在。'
  })
  assert.deepEqual(await ipc.invoke('history:compress'), {
    ok: false,
    error: '历史记录达到 {count} 条后才能压缩。',
    compressed: 0,
    kept: 10
  })
})

test('历史压缩拒绝公网 HTTP 地址', async () => {
  const ipc = fakeIpc()
  const history = {
    list: () => Array.from({ length: 1000 }, () => ({ id: 'x' })),
    loadFailed: () => false
  } as unknown as HistoryStore
  registerDataIpc(ipc.handle, {
    history,
    favorites: {} as FavoriteStore,
    usage: {} as UsageStore,
    settings: {
      get: () => ({ defaultProviderId: 'p', defaultModel: 'm', localOnly: false }),
      getProvider: () => ({
        id: 'p',
        name: 'P',
        baseUrl: 'http://evil.example.com/v1',
        models: ['m']
      })
    } as unknown as SettingsStore,
    mt: (key) => key,
    notifySettings: () => {}
  })
  const result = (await ipc.invoke('history:compress')) as { ok: boolean; error: string }
  assert.equal(result.ok, false)
  assert.match(result.error, /HTTPS/)
})

test('数据 IPC 覆盖读取失败、删除、清空和收藏切换', () => {
  const ipc = fakeIpc()
  const notices: string[] = []
  const removed: string[] = []
  const added: Array<{ id: string; turnId: string }> = []
  const history = {
    loadFailed: () => true,
    get: () => ({ id: 'h1', text: '原文' }),
    list: () => [],
    listSummaries: () => [],
    remove: () => true,
    clear: () => false
  } as unknown as HistoryStore
  let existingFavorite = true
  const favorites = {
    loadFailed: () => true,
    list: () => [],
    findByTurnId: () => {
      const value = existingFavorite ? { id: 'f1' } : undefined
      existingFavorite = false
      return value
    },
    newId: () => 'f2',
    remove: (id: string) => {
      removed.push(id)
      return false
    },
    clear: () => true,
    add: (item: { id: string; turnId: string }) => {
      added.push(item)
      return false
    }
  } as unknown as FavoriteStore
  const usage = {
    loadFailed: () => true,
    summary: () => ({ total: { requests: 1 } }),
    clear: () => {}
  } as unknown as UsageStore
  registerDataIpc(ipc.handle, {
    history,
    favorites,
    usage,
    settings: {} as SettingsStore,
    mt: (key) => key,
    notifySettings: (channel) => notices.push(channel)
  })

  assert.throws(() => ipc.invoke('usage:get'), /用量记录读取失败/)
  assert.deepEqual(ipc.invoke('usage:clear'), { total: { requests: 1 } })
  assert.throws(() => ipc.invoke('history:list'), /历史记录读取失败/)
  assert.throws(() => ipc.invoke('history:summaries'), /历史记录读取失败/)
  assert.deepEqual(ipc.invoke('history:delete', '1'), [])
  assert.throws(() => ipc.invoke('history:clear'), /清空历史记录写入磁盘失败/)
  assert.throws(() => ipc.invoke('favorites:list'), /收藏读取失败/)
  assert.throws(() => ipc.invoke('favorites:delete', 'x'), /删除收藏写入磁盘失败/)
  assert.deepEqual(ipc.invoke('favorites:clear'), [])
  assert.deepEqual(ipc.invoke('favorites:toggle-history', 'h1'), {
    ok: false,
    favorited: true,
    id: 'f1',
    error: '收藏写入磁盘失败，请检查磁盘空间。'
  })
  assert.deepEqual(ipc.invoke('favorites:toggle-history', 'h1'), {
    ok: false,
    favorited: false,
    error: '收藏写入磁盘失败，请检查磁盘空间。'
  })
  assert.deepEqual(removed, ['x', 'f1'])
  assert.equal(added.length, 1)
  assert.deepEqual(notices, [])
})

test('收藏已有记录时删除成功并通知界面', () => {
  const ipc = fakeIpc()
  const notices: string[] = []
  registerDataIpc(ipc.handle, {
    history: {
      get: () => ({ id: 'h1' }),
      list: () => []
    } as unknown as HistoryStore,
    favorites: {
      findByTurnId: () => ({ id: 'f1' }),
      remove: () => true
    } as unknown as FavoriteStore,
    usage: {} as UsageStore,
    settings: {} as SettingsStore,
    mt: (key) => key,
    notifySettings: (channel) => notices.push(channel)
  })
  assert.deepEqual(ipc.invoke('favorites:toggle-history', 'h1'), {
    ok: true,
    favorited: false,
    id: 'f1'
  })
  assert.deepEqual(notices, ['favorites:changed'])
})

test('服务商 IPC 先校验地址与协议', async () => {
  const ipc = fakeIpc()
  const updates: Array<Record<string, unknown>> = []
  const settings = {
    get: () => ({ localOnly: false, defaultModel: '' }),
    getProvider: () => undefined,
    update: (patch: Record<string, unknown>) => updates.push(patch),
    saveProvider: () => {},
    removeProvider: () => {},
    apiKey: () => '',
    flush: () => true,
    getLastWriteError: () => null
  } as unknown as SettingsStore
  let apps = 0
  registerProviderIpc(ipc.handle, {
    settings,
    getState: () => ({}) as never,
    broadcast: () => {},
    applySideEffects: () => {},
    ensureSaved: () => {},
    mt: (key) => key,
    listApps: () => {
      apps += 1
      return []
    }
  })

  assert.equal(ipc.channels.length, 5)
  assert.throws(() => ipc.invoke('provider:save', { baseUrl: '  ' }), /Base URL 不能为空/)
  assert.throws(
    () => ipc.invoke('provider:save', { baseUrl: 'http://example.com', kind: 'openai' }),
    /HTTPS/
  )
  assert.deepEqual(await ipc.invoke('provider:test', 'missing'), {
    ok: false,
    models: [],
    error: '模型服务不存在'
  })
  ipc.invoke('apps:list', true)
  assert.equal(apps, 1)
  ipc.invoke('settings:update', { answerDepth: 'brief' })
  assert.deepEqual(updates, [{ answerDepth: 'brief' }])
})

test('历史压缩在缺服务、缺模型、非法地址和仅本机模式前拦截', async () => {
  const cases = [
    {
      settings: { defaultProviderId: 'p', defaultModel: 'm', localOnly: false },
      provider: undefined,
      error: '没有可用的模型服务，请先去「模型服务」配置。'
    },
    {
      settings: { defaultProviderId: 'p', defaultModel: '', localOnly: false },
      provider: {
        id: 'p',
        name: 'P',
        baseUrl: 'http://127.0.0.1:11434/v1',
        models: [],
        kind: 'openai',
        builtin: false,
        priceIn: 0,
        priceOut: 0
      },
      error: '还没有选择模型，请先去「模型服务」选择模型。'
    },
    {
      settings: { defaultProviderId: 'p', defaultModel: 'm', localOnly: false },
      provider: {
        id: 'p',
        name: 'P',
        baseUrl: 'http://evil.example.com/v1',
        models: ['m'],
        kind: 'openai',
        builtin: false,
        priceIn: 0,
        priceOut: 0
      },
      error: '云端服务必须使用 HTTPS；HTTP 只允许本机或内网地址'
    },
    {
      settings: { defaultProviderId: 'p', defaultModel: 'm', localOnly: true },
      provider: {
        id: 'p',
        name: 'P',
        baseUrl: 'https://api.example.com/v1',
        models: ['m'],
        kind: 'openai',
        builtin: false,
        priceIn: 0,
        priceOut: 0
      },
      error: '已开启「仅本机」模式，当前模型不是本机地址，压缩请求已被阻止。'
    }
  ]
  for (const item of cases) {
    const ipc = fakeIpc()
    let compressed = false
    registerDataIpc(ipc.handle, {
      history: {
        list: () => Array.from({ length: 1000 }, () => ({ id: 'x' }))
      } as unknown as HistoryStore,
      favorites: {} as FavoriteStore,
      usage: {} as UsageStore,
      settings: {
        get: () => item.settings,
        getProvider: () => item.provider
      } as unknown as SettingsStore,
      mt: (key) => key,
      notifySettings: () => {},
      compress: (async () => {
        compressed = true
        return { compressed: 0, kept: 1000, summary: '' }
      }) as never
    })
    assert.deepEqual(await ipc.invoke('history:compress'), {
      ok: false,
      error: item.error,
      compressed: 0,
      kept: 1000
    })
    assert.equal(compressed, false)
  }
})

test('历史压缩成功时转发进度并记录用量', async () => {
  const ipc = fakeIpc()
  const notifications: Array<{ channel: string; payload?: unknown }> = []
  registerDataIpc(ipc.handle, {
    history: {
      list: () => Array.from({ length: 1000 }, () => ({ id: 'x' }))
    } as unknown as HistoryStore,
    favorites: {} as FavoriteStore,
    usage: {} as UsageStore,
    settings: {
      get: () => ({ defaultProviderId: 'p', defaultModel: 'm', localOnly: false }),
      getProvider: () => ({
        id: 'p',
        name: 'P',
        kind: 'openai',
        baseUrl: 'http://127.0.0.1:11434/v1',
        models: ['m'],
        builtin: false,
        priceIn: 0,
        priceOut: 0
      }),
      apiKey: () => 'k'
    } as unknown as SettingsStore,
    mt: (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
    notifySettings: (channel, payload) => notifications.push({ channel, payload }),
    compress: (async (input: { onProgress: (progress: { done: number; total: number; message: string }) => void }) => {
      input.onProgress({ done: 1, total: 2, message: '第 1/2 批' })
      input.onProgress({ done: 1, total: 2, message: '已整理 1/2 条' })
      return { compressed: 3, kept: 2, summary: '摘要' }
    }) as never
  })
  const result = await ipc.invoke('history:compress')
  assert.deepEqual(result, { ok: true, compressed: 3, kept: 2, summary: '摘要' })
  assert.deepEqual(
    notifications.map((item) => item.channel),
    ['history:compress-progress', 'history:compress-progress', 'history:changed', 'usage:changed']
  )
  assert.match(
    String((notifications[0].payload as { message: string }).message),
    /第 \{done\}\/\{total\} 批/
  )
})

test('历史压缩失败时记录失败用量并解锁重试', async () => {
  const ipc = fakeIpc()
  const added: Array<{ ok: boolean; error?: string }> = []
  const notifications: string[] = []
  registerDataIpc(ipc.handle, {
    history: {
      list: () => Array.from({ length: 1000 }, () => ({ id: 'x' }))
    } as unknown as HistoryStore,
    favorites: {} as FavoriteStore,
    usage: {
      newId: () => 'u',
      add: (record: { ok: boolean; error?: string }) => added.push(record)
    } as unknown as UsageStore,
    settings: {
      get: () => ({ defaultProviderId: 'p', defaultModel: 'm', localOnly: false }),
      getProvider: () => ({
        id: 'p',
        name: 'P',
        kind: 'openai',
        baseUrl: 'http://127.0.0.1:11434/v1',
        models: ['m'],
        builtin: false,
        priceIn: 0,
        priceOut: 0
      }),
      apiKey: () => 'k'
    } as unknown as SettingsStore,
    mt: (key) => key,
    notifySettings: (channel) => notifications.push(channel),
    compress: (async () => {
      throw new Error('模型超时')
    }) as never
  })
  assert.deepEqual(await ipc.invoke('history:compress'), {
    ok: false,
    error: '模型超时',
    compressed: 0,
    kept: 1000
  })
  assert.equal(added.length, 1)
  assert.equal(added[0].ok, false)
  assert.deepEqual(notifications, ['usage:changed'])
})

test('服务商保存、删除、本机限制与连接测试', async (t) => {
  const ipc = fakeIpc()
  const saved: unknown[] = []
  const removed: string[] = []
  let broadcasts = 0
  let defaultModel = ''
  const provider = {
    id: 'p',
    name: '本地',
    kind: 'openai' as const,
    baseUrl: 'http://127.0.0.1:11434/v1',
    models: [] as string[],
    builtin: false,
    priceIn: 0,
    priceOut: 0
  }
  const settings = {
    get: () => ({ localOnly: false, defaultModel }),
    getProvider: () => provider,
    update: (patch: { defaultModel?: string }) => {
      defaultModel = patch.defaultModel ?? ''
    },
    saveProvider: (patch: unknown) => saved.push(patch),
    removeProvider: (id: string) => removed.push(id),
    setModels: (_id: string, models: string[]) => {
      provider.models = models
    },
    apiKey: () => 'k',
    flush: () => true,
    getLastWriteError: () => null
  } as unknown as SettingsStore
  registerProviderIpc(ipc.handle, {
    settings,
    getState: () => ({}) as never,
    broadcast: () => {
      broadcasts += 1
    },
    applySideEffects: () => {},
    ensureSaved: () => {},
    mt: (key) => key,
    listApps: () => []
  })

  ipc.invoke('provider:save', { baseUrl: 'http://127.0.0.1:11434/v1', kind: 'openai' })
  assert.equal(saved.length, 1)
  assert.throws(
    () => ipc.invoke('provider:save', { baseUrl: 'https://api.example.com', kind: 'bad' }),
    /不支持的协议类型/
  )
  ipc.invoke('provider:remove', 'p')
  assert.deepEqual(removed, ['p'])

  provider.baseUrl = 'https://api.example.com/v1'
  settings.get = (() => ({ localOnly: true, defaultModel: '' })) as never
  assert.deepEqual(await ipc.invoke('provider:test', 'p'), {
    ok: false,
    models: [],
    error: '已开启「仅本机」模式，已阻止非本机地址'
  })

  provider.baseUrl = 'http://127.0.0.1:11434/v1'
  settings.get = (() => ({ localOnly: false, defaultModel: '' })) as never
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })) as typeof fetch
  t.after(() => {
    globalThis.fetch = originalFetch
  })
  assert.deepEqual(await ipc.invoke('provider:test', 'p'), { ok: true, models: ['m1', 'm2'] })
  assert.equal(defaultModel, 'm1')
  assert.ok(broadcasts >= 1)

  globalThis.fetch = (async () => {
    throw new Error('fetch failed')
  }) as typeof fetch
  assert.deepEqual(await ipc.invoke('provider:test', 'p'), {
    ok: false,
    models: [],
    error: '连不上 {name}。请确认它已经启动，然后再试一次。'
  })
})
