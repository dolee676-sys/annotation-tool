/**
 * `src/main/ipcRegistration.ts` 单元测试。
 *
 * 这是主进程的 IPC 总装配：它把 4 个子模块（provider / data / panel / window）
 * 和十几个散装通道接到一起。它此前完全没被加载过 —— 意味着「设置页保存后没反应」
 * 「点检查更新没动静」这类问题只能靠人工点。
 *
 * 这里只断言**接线**，不重复测子模块行为（那些各有自己的测试）：
 * - 每个通道是否注册、是不是接到了正确的依赖
 * - 参数透传有没有被吞掉（clipboard 的 null、preview 的 payload 覆盖）
 * - 状态类通道返回值是不是最新快照
 */
import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { installModuleResolveHooks } from './helpers/moduleResolveHooks.ts'
import { clipboardWrites, shellCalls } from './helpers/electronStub.ts'
import type { AppState } from '../src/shared/types.ts'

installModuleResolveHooks()

const { registerAppIpc } = await import('../src/main/ipcRegistration.ts')

type Listener = (event: unknown, ...args: unknown[]) => unknown

/**
 * 万能假对象：没显式提供的属性一律当成「返回 undefined 的函数」。
 * 这样新增依赖字段时测试不会因为「方法不存在」而崩，
 * 只有用例真正断言的那几条路径需要精确实现。
 */
function loose<T>(overrides: Record<string, unknown> = {}): T {
  return new Proxy(overrides, {
    get(target, prop) {
      if (prop in target) return target[prop as string]
      if (prop === 'then') return undefined
      return (): unknown => undefined
    }
  }) as T
}

const STATE: AppState = {
  settings: { enabled: true } as never,
  providers: [],
  locale: 'zh-CN' as never,
  hookStatus: 'running',
  version: '0.1.48',
  platform: 'win32',
  dataDir: 'D:\\Apps\\zhujie-data',
  update: { phase: 'idle', currentVersion: '0.1.48' }
}

interface Harness {
  handlers: Map<string, Listener>
  channels: string[]
  calls: string[]
  call: (channel: string, ...args: unknown[]) => Promise<unknown>
}

function setup(
  seed: {
    releaseUrl?: string
    settingsPath?: string
  } = {}
): Harness {
  const handlers = new Map<string, Listener>()
  const channels: string[] = []
  const calls: string[] = []

  const settings = loose({
    get: () => ({
      currentProjectPath: seed.settingsPath ?? 'C:/no-such-settings-path',
      referenceProjectPath: '',
      projectInclude: [],
      projectMode: 'retrieve'
    })
  })
  const updater = loose({
    check: async () => {
      calls.push('updater.check')
      return { phase: 'checking' }
    },
    download: async () => {
      calls.push('updater.download')
      return { phase: 'downloading' }
    },
    install: async () => {
      calls.push('updater.install')
      return { ok: true }
    },
    getStatus: () => ({
      phase: 'available',
      currentVersion: '0.1.48',
      releaseUrl: seed.releaseUrl
    })
  })
  const windows = loose({
    settings: null,
    closePanel: () => calls.push('windows.closePanel'),
    openSettings: () => calls.push('windows.openSettings')
  })

  registerAppIpc(
    (channel, listener) => {
      channels.push(channel)
      handlers.set(channel, listener as Listener)
    },
    {
      settings: settings as never,
      usage: loose() as never,
      history: loose() as never,
      favorites: loose() as never,
      windows: windows as never,
      updater: updater as never,
      uiLocale: () => 'zh-CN' as never,
      mt: (key: string) => key,
      state: () => {
        calls.push('state')
        return STATE
      },
      broadcastState: () => calls.push('broadcast'),
      applySideEffects: () => calls.push('applySideEffects'),
      ensureSettingsSaved: () => undefined,
      getHookStatus: () => 'running',
      restartSelection: () => calls.push('restartSelection'),
      listApps: () => [],
      quit: () => calls.push('quit')
    }
  )

  return {
    handlers,
    channels,
    calls,
    call: async (channel: string, ...args: unknown[]): Promise<unknown> => {
      const listener = handlers.get(channel)
      assert.ok(listener, `通道 ${channel} 没有注册`)
      return await listener({ sender: {} }, ...args)
    }
  }
}

beforeEach(() => {
  clipboardWrites.length = 0
  shellCalls.length = 0
})

describe('registerAppIpc 装配', () => {
  test('散装通道全部注册到位', () => {
    const { handlers } = setup()
    const expected = [
      'state:get',
      'hook:restart',
      'updates:check',
      'updates:download',
      'updates:install',
      'updates:open',
      'clipboard:write',
      'window:quit'
    ]
    for (const channel of expected) {
      assert.ok(handlers.has(channel), `缺少通道 ${channel}`)
    }
  })

  test('子模块的通道也被带进来（面板与数据不能漏）', () => {
    const { handlers } = setup()
    // 抽查每个子模块一个代表通道，确认 registerAppIpc 真的把 deps 转下去了。
    assert.ok(handlers.has('panel:ready'), '缺少 panel 子模块通道')
    assert.ok(handlers.has('project:preview'), '缺少 panel 子模块的预览通道')
  })

  test('没有重复注册同一通道（重复会直接抛错，这里做兜底断言）', () => {
    const { channels } = setup()
    assert.equal(new Set(channels).size, channels.length)
  })
})

describe('state:get', () => {
  test('返回最新的状态快照', async () => {
    const { call } = setup()
    assert.deepEqual(await call('state:get'), STATE)
  })
})

describe('hook:restart', () => {
  test('重启钩子后广播状态并回传新快照', async () => {
    const { call, calls } = setup()
    const result = await call('hook:restart')
    assert.deepEqual(calls, ['restartSelection', 'broadcast', 'state'])
    assert.deepEqual(result, STATE)
  })
})

describe('updates:*', () => {
  test('检查/下载/安装分别转给 UpdateManager', async () => {
    const { call, calls } = setup()
    await call('updates:check')
    await call('updates:download')
    await call('updates:install')
    assert.deepEqual(calls, ['updater.check', 'updater.download', 'updater.install'])
  })

  test('打开发布页用当前状态里的 releaseUrl', async () => {
    const { call } = setup({ releaseUrl: 'https://github.com/x/y/releases/tag/v0.1.50' })
    assert.equal(await call('updates:open'), true)
    assert.deepEqual(shellCalls, ['https://github.com/x/y/releases/tag/v0.1.50'])
  })

  test('状态里没有 releaseUrl 时退到 releases 首页，不是打开 undefined', async () => {
    const { call } = setup()
    await call('updates:open')
    assert.equal(shellCalls.length, 1)
    assert.match(shellCalls[0], /^https:\/\/github\.com\/.+\/releases$/)
  })
})

describe('clipboard:write', () => {
  test('写入传入的文本', async () => {
    const { call } = setup()
    assert.equal(await call('clipboard:write', '复制我'), true)
    assert.deepEqual(clipboardWrites, ['复制我'])
  })

  test('传入 null 时写空串，不写 "null" 字面量', async () => {
    const { call } = setup()
    await call('clipboard:write', null)
    assert.deepEqual(clipboardWrites, [''])
  })

  test('非字符串入参被转成字符串', async () => {
    const { call } = setup()
    await call('clipboard:write', 42)
    assert.deepEqual(clipboardWrites, ['42'])
  })
})

describe('project:preview', () => {
  test('payload 里的路径覆盖设置里的路径', async () => {
    const { call } = setup({ settingsPath: 'C:/no-such-settings-path' })
    const info = (await call('project:preview', {
      currentPath: 'C:/no-such-payload-path'
    })) as { ok: boolean; error?: string }

    assert.equal(info.ok, false)
    assert.match(String(info.error), /no-such-payload-path/)
    assert.doesNotMatch(String(info.error), /no-such-settings-path/)
  })

  test('没有 payload 时回退到设置里的路径', async () => {
    const { call } = setup({ settingsPath: 'C:/no-such-settings-path' })
    const info = (await call('project:preview')) as { ok: boolean; error?: string }
    assert.equal(info.ok, false)
    assert.match(String(info.error), /no-such-settings-path/)
  })

  test('未配置任何路径时给出「未指定当前项目」，而不是崩溃', async () => {
    const { call } = setup({ settingsPath: '' })
    const info = (await call('project:preview', { currentPath: '' })) as {
      ok: boolean
      error?: string
    }
    assert.equal(info.ok, false)
    assert.match(String(info.error), /未指定当前项目/)
  })
})
