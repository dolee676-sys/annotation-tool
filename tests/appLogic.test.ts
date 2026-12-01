/**
 * `src/main/appLogic.ts` 单元测试。
 *
 * 这些函数原本写在 `index.ts` 里，而 index.ts 一 import 就要拿单实例锁、
 * 注册 app 事件，所以它们几十年（好吧，几轮迭代）都没有任何测试。
 * 搬家之后这里补上，重点是**分支边界**，不是行覆盖率：
 * - 关掉划词时必须同时收起小框并停钩子，漏一个就是「关了还弹」
 * - 开发模式下写开机启动项会污染开发机，必须拦住
 * - IPC 来源校验错了就是安全漏洞，正反两侧都要锁
 * - 本地模型补拉不能覆盖用户已选的默认模型
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { installModuleResolveHooks } from './helpers/moduleResolveHooks.ts'
import {
  applySideEffects,
  assertTrustedIpcSender,
  buildAppState,
  isTrustedIpcSender,
  probeLocalModels,
  type SideEffectDeps
} from '../src/main/appLogic.ts'

installModuleResolveHooks()

/** 记录 applySideEffects 到底动了哪些副作用，顺序也记下来（先收框后停钩子是有意的）。 */
function makeSideEffectSpy(overrides: Partial<SideEffectDeps> = {}): {
  deps: SideEffectDeps
  calls: string[]
  loginItems: Array<{ openAtLogin: boolean; path: string; args: string[] }>
  warnings: string[]
} {
  const calls: string[] = []
  const loginItems: Array<{ openAtLogin: boolean; path: string; args: string[] }> = []
  const warnings: string[] = []
  const deps: SideEffectDeps = {
    hideChip: (): void => {
      calls.push('hideChip')
    },
    stopSelection: (): void => {
      calls.push('stopSelection')
    },
    startSelection: (): void => {
      calls.push('startSelection')
    },
    isPackaged: true,
    execPath: 'C:\\Apps\\zhujie\\zhujie.exe',
    setLoginItemSettings: (settings): void => {
      loginItems.push(settings)
    },
    warn: (message): void => {
      warnings.push(message)
    },
    ...overrides
  }
  return { deps, calls, loginItems, warnings }
}

describe('buildAppState', () => {
  const baseDeps = {
    settings: {
      getView: () => ({ enabled: true }) as never,
      getProvidersView: () => [{ id: 'p1' }] as never
    },
    locale: 'zh-CN' as never,
    hookStatus: 'running' as const,
    version: '0.1.48',
    platform: 'win32',
    dataDir: 'D:\\Apps\\zhujie-data'
  }

  test('updater 还没建起来时，update 兜底成 idle 而不是 undefined', () => {
    const state = buildAppState(baseDeps)
    assert.deepEqual(state.update, { phase: 'idle', currentVersion: '0.1.48' })
  })

  test('updater 已存在时原样透传它的状态', () => {
    const state = buildAppState({
      ...baseDeps,
      update: { phase: 'available', currentVersion: '0.1.48', latestVersion: '0.1.50' }
    })
    assert.equal(state.update.phase, 'available')
    assert.equal(state.update.latestVersion, '0.1.50')
  })

  test('settings 与 providers 走 store 的视图方法，不直接暴露原始配置', () => {
    const state = buildAppState(baseDeps)
    assert.deepEqual(state.settings, { enabled: true })
    assert.deepEqual(state.providers, [{ id: 'p1' }])
  })

  test('没有 hookError 时字段是 undefined，不能写成空字符串', () => {
    const state = buildAppState(baseDeps)
    assert.equal(state.hookError, undefined)
    assert.equal(state.hookStatus, 'running')
  })

  test('hookStatus 为 stopped 时如实上报（钩子没起来要能被设置页看出来）', () => {
    const state = buildAppState({ ...baseDeps, hookStatus: 'stopped' })
    assert.equal(state.hookStatus, 'stopped')
  })
})

describe('applySideEffects · 划词开关', () => {
  test('关闭划词时既收起小框也停掉钩子', () => {
    const spy = makeSideEffectSpy()
    applySideEffects(spy.deps, { enabled: false })
    assert.deepEqual(spy.calls, ['hideChip', 'stopSelection'])
  })

  test('开启划词时只启动钩子，不重复收框', () => {
    const spy = makeSideEffectSpy()
    applySideEffects(spy.deps, { enabled: true })
    assert.deepEqual(spy.calls, ['startSelection'])
  })

  test('patch 里没带 enabled 时不动钩子（改别的设置不该顺带重启它）', () => {
    const spy = makeSideEffectSpy()
    applySideEffects(spy.deps, { answerDepth: 'deep' as never })
    assert.deepEqual(spy.calls, [])
  })

  test('enabled 为 undefined 也不触发 —— 判定必须是严格布尔，不能按真假值', () => {
    const spy = makeSideEffectSpy()
    applySideEffects(spy.deps, { enabled: undefined })
    assert.deepEqual(spy.calls, [])
  })
})

describe('applySideEffects · 开机启动', () => {
  test('打包版开启开机启动时写入启动项，并带 --hidden 参数（避免开机弹窗）', () => {
    const spy = makeSideEffectSpy()
    applySideEffects(spy.deps, { launchAtLogin: true })
    assert.deepEqual(spy.loginItems, [
      { openAtLogin: true, path: 'C:\\Apps\\zhujie\\zhujie.exe', args: ['--hidden'] }
    ])
  })

  test('关闭开机启动时写入 false，不是靠删除启动项', () => {
    const spy = makeSideEffectSpy()
    applySideEffects(spy.deps, { launchAtLogin: false })
    assert.equal(spy.loginItems.length, 1)
    assert.equal(spy.loginItems[0].openAtLogin, false)
  })

  test('开发模式只警告，绝不写系统启动项', () => {
    const spy = makeSideEffectSpy({ isPackaged: false })
    applySideEffects(spy.deps, { launchAtLogin: true })
    assert.deepEqual(spy.loginItems, [])
    assert.equal(spy.warnings.length, 1)
    assert.match(spy.warnings[0], /开发模式不注册开机启动/)
  })

  test('开发模式下即使关掉开机启动也不写启动项（同样只警告）', () => {
    const spy = makeSideEffectSpy({ isPackaged: false })
    applySideEffects(spy.deps, { launchAtLogin: false })
    assert.deepEqual(spy.loginItems, [])
    assert.equal(spy.warnings.length, 1)
  })

  test('同时改 enabled 和 launchAtLogin 时两件事都做，不是互斥', () => {
    const spy = makeSideEffectSpy()
    applySideEffects(spy.deps, { enabled: false, launchAtLogin: true })
    assert.deepEqual(spy.calls, ['hideChip', 'stopSelection'])
    assert.equal(spy.loginItems.length, 1)
  })

  test('launchAtLogin 非布尔值时直接忽略', () => {
    const spy = makeSideEffectSpy()
    applySideEffects(spy.deps, { launchAtLogin: 'yes' as never })
    assert.deepEqual(spy.loginItems, [])
    assert.deepEqual(spy.warnings, [])
  })
})

describe('IPC 来源校验', () => {
  const appFileUrl = 'file:///C:/Apps/zhujie/resources/app.asar/out/renderer/index.html'

  test('信任打包后渲染进程自己的 file:// 页面', () => {
    assert.equal(isTrustedIpcSender(appFileUrl, { rendererFile: appFileUrl }), true)
  })

  test('hash 与查询串不影响判定（面板会带 #panel 打开）', () => {
    assert.equal(isTrustedIpcSender(`${appFileUrl}#panel`, { rendererFile: appFileUrl }), true)
  })

  test('拒绝外部 http(s) 页面', () => {
    assert.equal(isTrustedIpcSender('https://evil.example/x', { rendererFile: appFileUrl }), false)
  })

  test('拒绝空来源（没有 senderFrame 的情况）', () => {
    assert.equal(isTrustedIpcSender('', { rendererFile: appFileUrl }), false)
  })

  test('开发模式下信任 dev server 同源页面', () => {
    const devUrl = 'http://localhost:5173'
    assert.equal(
      isTrustedIpcSender('http://localhost:5173/index.html#panel', {
        rendererFile: appFileUrl,
        devUrl
      }),
      true
    )
  })

  test('开发模式下不信任同前缀但不同源的地址', () => {
    const devUrl = 'http://localhost:5173'
    assert.equal(
      isTrustedIpcSender('http://localhost:5173.evil.example/index.html', {
        rendererFile: appFileUrl,
        devUrl
      }),
      false
    )
  })

  test('开发模式下不再信任打包的 file:// 页面（够用即可，不叠加信任）', () => {
    assert.equal(
      isTrustedIpcSender(appFileUrl, { rendererFile: appFileUrl, devUrl: 'http://localhost:5173' }),
      false
    )
  })

  test('assert 版本对可信来源不抛错', () => {
    assert.doesNotThrow(() =>
      assertTrustedIpcSender(appFileUrl, { rendererFile: appFileUrl })
    )
  })

  test('assert 版本对不可信来源抛错，且错误信息可读', () => {
    assert.throws(
      () => assertTrustedIpcSender('https://evil.example', { rendererFile: appFileUrl }),
      /拒绝来自不可信页面的请求/
    )
  })
})

describe('probeLocalModels · 本地模型补拉', () => {
  interface FakeProvider {
    id: string
    baseUrl: string
    models: string[]
  }

  function makeProbeDeps(
    providers: FakeProvider[],
    probeImpl: (provider: FakeProvider) => Promise<string[]>,
    seed: { defaultModel?: string } = {}
  ): {
    deps: Parameters<typeof probeLocalModels<FakeProvider>>[0]
    setModelsCalls: Array<[string, string[]]>
    defaultCalls: Array<[string, string]>
    probed: string[]
  } {
    const setModelsCalls: Array<[string, string[]]> = []
    const defaultCalls: Array<[string, string]> = []
    const probed: string[] = []
    let defaultModel = seed.defaultModel ?? ''
    const deps = {
      providers,
      isLocal: (baseUrl: string): boolean => /^https?:\/\/(localhost|127\.0\.0\.1)/.test(baseUrl),
      apiKey: (): string => 'k',
      probe: async (provider: FakeProvider): Promise<string[]> => {
        probed.push(provider.id)
        return probeImpl(provider)
      },
      setModels: (providerId: string, models: string[]): void => {
        setModelsCalls.push([providerId, models])
      },
      defaultModel: (): string => defaultModel,
      setDefaultModel: (providerId: string, model: string): void => {
        defaultCalls.push([providerId, model])
        defaultModel = model
      }
    }
    return { deps, setModelsCalls, defaultCalls, probed }
  }

  test('已有模型列表的 provider 不重复探测', async () => {
    const harness = makeProbeDeps(
      [{ id: 'lm', baseUrl: 'http://localhost:1234/v1', models: ['a'] }],
      async () => ['b']
    )
    const changed = await probeLocalModels(harness.deps)
    assert.equal(changed, false)
    assert.deepEqual(harness.probed, [])
  })

  test('云端 provider 不探测（只有本地服务才可能晚启动）', async () => {
    const harness = makeProbeDeps(
      [{ id: 'cloud', baseUrl: 'https://api.openai.com/v1', models: [] }],
      async () => ['gpt']
    )
    const changed = await probeLocalModels(harness.deps)
    assert.equal(changed, false)
    assert.deepEqual(harness.probed, [])
  })

  test('本地 provider 拉到模型后写入，并把第一个设为默认', async () => {
    const harness = makeProbeDeps(
      [{ id: 'lm', baseUrl: 'http://127.0.0.1:1234/v1', models: [] }],
      async () => ['qwen', 'llama']
    )
    const changed = await probeLocalModels(harness.deps)
    assert.equal(changed, true)
    assert.deepEqual(harness.setModelsCalls, [['lm', ['qwen', 'llama']]])
    assert.deepEqual(harness.defaultCalls, [['lm', 'qwen']])
  })

  test('用户已选过默认模型时不覆盖', async () => {
    const harness = makeProbeDeps(
      [{ id: 'lm', baseUrl: 'http://localhost:1234/v1', models: [] }],
      async () => ['qwen'],
      { defaultModel: 'my-choice' }
    )
    await probeLocalModels(harness.deps)
    assert.deepEqual(harness.defaultCalls, [])
    assert.deepEqual(harness.setModelsCalls, [['lm', ['qwen']]])
  })

  test('探测失败静默跳过，不抛错也不改设置', async () => {
    const harness = makeProbeDeps(
      [{ id: 'lm', baseUrl: 'http://localhost:1234/v1', models: [] }],
      async () => {
        throw new Error('ECONNREFUSED')
      }
    )
    const changed = await probeLocalModels(harness.deps)
    assert.equal(changed, false)
    assert.deepEqual(harness.setModelsCalls, [])
  })

  test('拉到空列表时不算改动（服务起来了但还没加载模型）', async () => {
    const harness = makeProbeDeps(
      [{ id: 'lm', baseUrl: 'http://localhost:1234/v1', models: [] }],
      async () => []
    )
    const changed = await probeLocalModels(harness.deps)
    assert.equal(changed, false)
    assert.deepEqual(harness.setModelsCalls, [])
  })

  test('一个 provider 失败不影响后面的 provider', async () => {
    const harness = makeProbeDeps(
      [
        { id: 'bad', baseUrl: 'http://localhost:1/v1', models: [] },
        { id: 'good', baseUrl: 'http://127.0.0.1:2/v1', models: [] }
      ],
      async (provider) => {
        if (provider.id === 'bad') throw new Error('boom')
        return ['m1']
      }
    )
    const changed = await probeLocalModels(harness.deps)
    assert.equal(changed, true)
    assert.deepEqual(harness.setModelsCalls, [['good', ['m1']]])
  })

  test('全部跳过时返回 false，调用方据此不广播状态', async () => {
    const harness = makeProbeDeps([], async () => ['x'])
    assert.equal(await probeLocalModels(harness.deps), false)
  })
})
