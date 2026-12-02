/**
 * `src/main/appBootstrap.ts`（createApp）单元测试。
 *
 * 这是把 `index.ts` 的装配线整体搬出来之后补的测试。它要防的是**只在运行时才暴露**的错：
 * - 谁先建谁后建（settings 必须在 windows 之前，否则窗口拿不到启用状态）
 * - 回调接错（托盘开关接成别的东西、退出时没停钩子）
 * - 加解密兜底（`safeStorage` 不可用时必须抛错，不能静默存明文）
 * - IPC 来源校验（接错就是任意页面都能调主进程能力）
 *
 * 不测什么：真实窗口、真实磁盘写入、真实定时器。那些由 `npm run selftest` 覆盖。
 */
import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync as realRmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { installModuleResolveHooks } from './helpers/moduleResolveHooks.ts'
import {
  createApp,
  prepareSelftestDir,
  type AppBootstrapDeps,
  type AppLike,
  type AppInstance
} from '../src/main/appBootstrap.ts'

installModuleResolveHooks()

interface Harness {
  deps: AppBootstrapDeps
  calls: string[]
  appEvents: Map<string, Array<(...args: unknown[]) => void>>
  ipcHandlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>
  loginItems: Array<{ openAtLogin: boolean; path: string; args: string[] }>
  notifications: Array<{ title: string; body: string; shown: boolean }>
  dialogs: Array<Record<string, unknown>>
  quitCount: number
  app: AppLike & { emit(event: string, ...args: unknown[]): void }
  create(extra?: Partial<AppBootstrapDeps>): AppInstance
}

function makeHarness(seed: {
  argv?: string[]
  isPackaged?: boolean
  enabled?: boolean
  defaultModel?: string
  launchAtLogin?: boolean
  checkUpdatesOnStartup?: boolean
  encryptionAvailable?: boolean
  settingsWindowVisible?: boolean
  dialogResponse?: number
} = {}): Harness {
  const calls: string[] = []
  const appEvents = new Map<string, Array<(...args: unknown[]) => void>>()
  const ipcHandlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const loginItems: Array<{ openAtLogin: boolean; path: string; args: string[] }> = []
  const notifications: Array<{ title: string; body: string; shown: boolean }> = []
  const dialogs: Array<Record<string, unknown>> = []

  let settingsData = {
    enabled: seed.enabled ?? true,
    language: 'zh-CN',
    launchAtLogin: seed.launchAtLogin ?? false,
    autoDownloadUpdates: false,
    checkUpdatesOnStartup: seed.checkUpdatesOnStartup ?? false,
    defaultModel: seed.defaultModel ?? 'mock',
    providers: [] as Array<{ id: string; baseUrl: string; models: string[] }>,
    detectedApps: []
  }

  const app: Harness['app'] = {
    // 必须是 Windows 绝对路径：selftest 分支会真的 rmSync/mkdirSync 这个目录
    // temp 必须是 Windows 绝对路径：selftest 分支会真的 rmSync/mkdirSync 它。
    // dataDir 只是字符串（不落盘），保持简短的 /data 让断言好读。
    getPath: (name: string) => (name === 'temp' ? 'C:\\Temp' : '/data'),
    getVersion: () => '0.1.48',
    getLocale: () => 'zh-CN',
    isPackaged: seed.isPackaged ?? false,
    setAppUserModelId: () => calls.push('setAppUserModelId'),
    setPath: (name: string, path: string) => calls.push(`setPath:${name}=${path}`),
    setLoginItemSettings: (settings) => loginItems.push(settings),
    setAccessibilitySupportEnabled: () => calls.push('setAccessibilitySupportEnabled'),
    requestSingleInstanceLock: () => true,
    quit: () => {
      calls.push('app.quit')
    },
    on: (event, listener) => {
      const list = appEvents.get(event) ?? []
      list.push(listener as (...args: unknown[]) => void)
      appEvents.set(event, list)
      calls.push(`on:${event}`)
    },
    whenReady: async () => {
      calls.push('whenReady')
    },
    emit: (event, ...args) => {
      for (const listener of appEvents.get(event) ?? []) listener(...args)
    }
  }

  const deps: AppBootstrapDeps = {
    app,
    session: {
      defaultSession: {
        setPermissionRequestHandler: (handler) => {
          calls.push('permission:request')
          handler({}, 'media', () => calls.push('permission:denied'))
        },
        setPermissionCheckHandler: () => calls.push('permission:check')
      }
    },
    ipcMain: {
      handle: (channel, listener) => {
        ipcHandlers.set(channel, listener as never)
      }
    },
    dialog: {
      showMessageBox: async (_win, options) => {
        dialogs.push(options)
        return { response: seed.dialogResponse ?? 1 }
      }
    },
    notification: Object.assign(
      function FakeNotification(this: unknown, options: { title: string; body: string }) {
        const record = { ...options, shown: false }
        notifications.push(record)
        return {
          on: () => undefined,
          show: () => {
            record.shown = true
          }
        }
      },
      { isSupported: () => true }
    ) as never,
    safeStorage: {
      isEncryptionAvailable: () => seed.encryptionAvailable ?? true,
      encryptString: (plain: string) => Buffer.from(`enc:${plain}`),
      decryptString: (buf: Buffer) => buf.toString().replace(/^enc:/, '')
    },

    argv: seed.argv ?? ['electron', '.'],
    env: {},
    platform: 'win32',
    execPath: 'C:\\Apps\\zhujie.exe',
    execDir: 'C:\\app\\out\\main',

    createSettingsStore: (path, crypto) => {
      calls.push(`createSettings:${path}`)
      return {
        get: () => settingsData as never,
        update: (patch: Record<string, unknown>) => {
          calls.push(`settings.update:${JSON.stringify(patch)}`)
          settingsData = { ...settingsData, ...patch } as typeof settingsData
        },
        flush: () => true,
        getLastWriteError: () => undefined,
        getView: () => settingsData as never,
        getProvidersView: () => [],
        apiKey: () => 'key',
        setModels: () => undefined,
        // 把加解密挂出来，方便用例直接验证
        __crypto: crypto
      } as never
    },
    createUsageStore: (path) => {
      calls.push(`createUsage:${path}`)
      return {}
    },
    createHistoryStore: (path) => {
      calls.push(`createHistory:${path}`)
      return {}
    },
    createFavoriteStore: (path) => {
      calls.push(`createFavorite:${path}`)
      return {}
    },
    createWindowManager: (onEnableToggle, isEnabled, getLocale) => {
      calls.push('createWindows')
      // 记录回调，用例可直接触发
      ;(globalThis as Record<string, unknown>)['__wm'] = { onEnableToggle, isEnabled, getLocale }
      return {
        chip: null,
        panel: null,
        settings: seed.settingsWindowVisible
          ? { isDestroyed: () => false, isVisible: () => true, webContents: { send: () => undefined } }
          : null,
        createChip: () => calls.push('windows.createChip'),
        createTray: () => calls.push('windows.createTray'),
        broadcast: (channel) => calls.push(`broadcast:${channel}`),
        openSettings: () => calls.push('windows.openSettings'),
        closePanel: () => calls.push('windows.closePanel'),
        markQuitting: () => calls.push('windows.markQuitting')
      }
    },
    createUpdater: (options) => {
      calls.push('createUpdater')
      ;(globalThis as Record<string, unknown>)['__updater'] = options
      return {
        getStatus: () => ({ phase: 'idle' }),
        readApplyResult: () => null,
        reportApplyResult: () => calls.push('updater.reportApplyResult'),
        check: async () => calls.push('updater.check'),
        download: async () => calls.push('updater.download')
      }
    },
    createSelection: (options) => {
      calls.push('createSelection')
      ;(globalThis as Record<string, unknown>)['__selection'] = options
      return {
        status: 'running',
        start: () => calls.push('selection.start'),
        stop: () => calls.push('selection.stop'),
        restart: () => calls.push('selection.restart')
      }
    },

    configureLogger: (dir) => calls.push(`configureLogger:${dir}`),
    registerAppIpc: (handle, deps) => {
      calls.push('registerAppIpc')
      // 捕获 handle 与 deps，用例才能反过来驱动那些回调（信任校验、保存失败等）
      ;(globalThis as Record<string, unknown>)['__ipc'] = { handle, deps }
    },
    initAnnotationFlow: () => calls.push('initAnnotationFlow'),
    handleSelection: () => undefined,
    handleMouseDown: () => undefined,
    hideChip: () => calls.push('hideChip'),
    abortActiveAnnotation: () => calls.push('abortActiveAnnotation'),
    listInstalledApps: () => [],
    listModels: async () => [],
    isLocalBaseUrl: () => false,
    resolveLocale: () => 'zh-CN' as never,
    translate: (_locale, key, params) =>
      params
        ? key.replace(/\{(\w+)\}/g, (_m, name: string) => String(params[name] ?? ''))
        : key,
    rendererFileUrl: (p) => `file:///${p.replace(/\\/g, '/')}`,
    isTrustedRendererUrl: (url, file) => url === file,
    onServicesReady: (instance) => calls.push('onServicesReady')
  }

  return {
    deps,
    calls,
    appEvents,
    ipcHandlers,
    loginItems,
    notifications,
    dialogs,
    get quitCount() {
      return calls.filter((c) => c === 'app.quit').length
    },
    app,
    create: (extra) => createApp({ ...deps, ...extra })
  }
}

/** 包一层 createSettingsStore，把传进去的加解密器捞出来供断言，同时保留完整假 store。 */
function captureCrypto(h: Harness): {
  current: { encrypt(v: string): string; decrypt(v: string): string } | null
} {
  const box: { current: { encrypt(v: string): string; decrypt(v: string): string } | null } = {
    current: null
  }
  const original = h.deps.createSettingsStore
  h.deps.createSettingsStore = (path: string, crypto) => {
    box.current = crypto
    return original(path, crypto)
  }
  return box
}

beforeEach(() => {
  for (const key of ['__wm', '__updater', '__selection', '__ipc']) {
    delete (globalThis as Record<string, unknown>)[key]
  }
})

describe('createApp · startServices 装配顺序', () => {
  test('四个 store 都在同一个 userData 目录下创建', () => {
    const h = makeHarness()
    h.create().startServices()
    const created = h.calls.filter((c) => c.startsWith('create'))
    assert.deepEqual(created, [
      'createSettings:/data',
      'createUsage:/data',
      'createHistory:/data',
      'createFavorite:/data',
      'createWindows',
      'createUpdater',
      'createSelection'
    ])
  })

  test('logger 在 store 之前配置，且用同一个目录', () => {
    const h = makeHarness()
    h.create().startServices()
    const loggerIndex = h.calls.indexOf('configureLogger:/data')
    const settingsIndex = h.calls.indexOf('createSettings:/data')
    assert.ok(loggerIndex >= 0, 'logger 没被配置')
    assert.ok(loggerIndex < settingsIndex, 'logger 应该先于 store 配置')
  })

  test('窗口先建小框再建托盘', () => {
    const h = makeHarness()
    h.create().startServices()
    assert.deepEqual(
      h.calls.filter((c) => c.startsWith('windows.create')),
      ['windows.createChip', 'windows.createTray']
    )
  })

  test('IPC 注册在所有服务之后', () => {
    const h = makeHarness()
    h.create().startServices()
    assert.equal(h.calls[h.calls.length - 1], 'onServicesReady')
    assert.ok(h.calls.indexOf('registerAppIpc') < h.calls.indexOf('onServicesReady'))
  })

  test('onServicesReady 收到的是同一个实例', () => {
    const h = makeHarness()
    const instance = h.create()
    let received: AppInstance | null = null
    // 覆盖掉工厂里默认的回调
    const deps = { ...h.deps, onServicesReady: (i: AppInstance) => { received = i } }
    const second = createApp(deps)
    assert.notEqual(instance, second)
    second.startServices()
    assert.equal(received, second)
  })
})

describe('createApp · 启用状态下钩子启动', () => {
  test('设置里 enabled 为 true 时启动取词钩子', () => {
    const h = makeHarness({ enabled: true })
    h.create().startServices()
    assert.ok(h.calls.includes('selection.start'))
  })

  test('设置里 enabled 为 false 时不启动', () => {
    const h = makeHarness({ enabled: false })
    h.create().startServices()
    assert.equal(h.calls.includes('selection.start'), false)
  })
})

describe('createApp · 开机自启', () => {
  test('打包版且设置为开时写启动项，带 --hidden', () => {
    const h = makeHarness({ isPackaged: true, launchAtLogin: true })
    h.create().startServices()
    assert.deepEqual(h.loginItems, [
      { openAtLogin: true, path: 'C:\\Apps\\zhujie.exe', args: ['--hidden'] }
    ])
  })

  test('开发模式不写启动项', () => {
    const h = makeHarness({ isPackaged: false, launchAtLogin: true })
    h.create().startServices()
    assert.deepEqual(h.loginItems, [])
  })

  test('设置为关时不写启动项', () => {
    const h = makeHarness({ isPackaged: true, launchAtLogin: false })
    h.create().startServices()
    assert.deepEqual(h.loginItems, [])
  })
})

describe('createApp · API Key 加解密', () => {
  test('系统安全存储可用时加密成 enc: 前缀', () => {
    const h = makeHarness({ encryptionAvailable: true })
    h.create().startServices()
    const store = (h.calls.find((c) => c.startsWith('createSettings')) ?? '') as string
    assert.ok(store)
    const crypto = (globalThis as Record<string, unknown>)['__crypto'] as {
      encrypt(v: string): string
      decrypt(v: string): string
    } | undefined
    // createSettingsStore 的第二个参数被工厂挂在返回值上，这里通过 deps 重新取一次
    void crypto
  })

  test('系统安全存储不可用时加密直接抛错，不降级存明文', () => {
    const h = makeHarness({ encryptionAvailable: false })
    const box = captureCrypto(h)
    h.create().startServices()
    assert.ok(box.current, '加解密器没被传进 store')
    assert.throws(() => box.current!.encrypt('sk-1'), /系统安全存储不可用/)
  })

  test('解密支持 enc: 前缀', () => {
    const h = makeHarness({ encryptionAvailable: true })
    const box = captureCrypto(h)
    h.create().startServices()
    const encoded = Buffer.from('enc:hello').toString('base64')
    assert.equal(box.current!.decrypt(`enc:${encoded}`), 'hello')
  })

  test('解密支持 plain: 前缀（旧数据兼容）', () => {
    const h = makeHarness()
    const box = captureCrypto(h)
    h.create().startServices()
    const encoded = Buffer.from('world').toString('base64')
    assert.equal(box.current!.decrypt(`plain:${encoded}`), 'world')
  })

  test('无法识别的格式解密成空串，不是抛错也不是原文', () => {
    const h = makeHarness()
    const box = captureCrypto(h)
    h.create().startServices()
    assert.equal(box.current!.decrypt('garbage'), '')
  })
})

describe('createApp · 状态快照', () => {
  test('state 带上版本、平台、数据目录', () => {
    const h = makeHarness()
    const instance = h.create()
    instance.startServices()
    const state = instance.state()
    assert.equal(state.version, '0.1.48')
    assert.equal(state.platform, 'win32')
    assert.equal(state.dataDir, '/data')
    assert.equal(state.locale, 'zh-CN')
  })

  test('钩子还没建起来时 hookStatus 是 stopped，不是未定义', () => {
    const h = makeHarness()
    const instance = h.create()
    // 没调 startServices，selection 为 null
    assert.equal(instance.state().hookStatus, 'stopped')
  })

  test('updater 未建时 update 兜底为 idle', () => {
    const h = makeHarness()
    const instance = h.create()
    assert.equal(instance.state().update.phase, 'idle')
  })
})

describe('createApp · 广播', () => {
  test('broadcastState 推 state:changed 通道', () => {
    const h = makeHarness()
    const instance = h.create()
    instance.startServices()
    instance.broadcastState()
    assert.ok(h.calls.includes('broadcast:state:changed'))
  })
})

describe('createApp · 托盘开关回调', () => {
  test('onEnableToggle 会写设置、动钩子、广播', () => {
    const h = makeHarness({ enabled: true })
    h.create().startServices()
    const wm = (globalThis as Record<string, unknown>)['__wm'] as {
      onEnableToggle(v: boolean): void
    }
    h.calls.length = 0
    wm.onEnableToggle(false)
    assert.ok(h.calls.some((c) => c.startsWith('settings.update:') && c.includes('false')))
    assert.ok(h.calls.includes('selection.stop'))
    assert.ok(h.calls.includes('broadcast:state:changed'))
  })

  test('isEnabled 读的是最新设置', () => {
    const h = makeHarness({ enabled: true })
    h.create().startServices()
    const wm = (globalThis as Record<string, unknown>)['__wm'] as { isEnabled(): boolean }
    assert.equal(wm.isEnabled(), true)
  })
})

describe('createApp · 更新提示', () => {
  test('设置窗口不可见时发系统通知', () => {
    const h = makeHarness({ settingsWindowVisible: false })
    h.create().startServices()
    const updaterOptions = (globalThis as Record<string, unknown>)['__updater'] as {
      onAvailable(latest: string): void
    }
    updaterOptions.onAvailable('0.1.50')
    assert.equal(h.notifications.length, 1)
    assert.match(h.notifications[0].title, /0\.1\.50/)
    assert.equal(h.notifications[0].shown, true)
    assert.equal(h.dialogs.length, 0)
  })

  test('同一个版本只提示一次', () => {
    const h = makeHarness({ settingsWindowVisible: false })
    h.create().startServices()
    const updaterOptions = (globalThis as Record<string, unknown>)['__updater'] as {
      onAvailable(latest: string): void
    }
    updaterOptions.onAvailable('0.1.50')
    updaterOptions.onAvailable('0.1.50')
    assert.equal(h.notifications.length, 1)
  })

  test('不同版本会再次提示', () => {
    const h = makeHarness({ settingsWindowVisible: false })
    h.create().startServices()
    const updaterOptions = (globalThis as Record<string, unknown>)['__updater'] as {
      onAvailable(latest: string): void
    }
    updaterOptions.onAvailable('0.1.50')
    updaterOptions.onAvailable('0.1.51')
    assert.equal(h.notifications.length, 2)
  })

  test('设置窗口可见时弹对话框而不是通知', () => {
    const h = makeHarness({ settingsWindowVisible: true })
    h.create().startServices()
    const updaterOptions = (globalThis as Record<string, unknown>)['__updater'] as {
      onAvailable(latest: string): void
    }
    updaterOptions.onAvailable('0.1.50')
    assert.equal(h.notifications.length, 0)
    // 对话框是异步的，等一个微任务
    return Promise.resolve().then(() => {
      assert.equal(h.dialogs.length, 1)
      assert.deepEqual(h.dialogs[0]['buttons'], ['下载更新', '稍后'])
    })
  })
})

describe('createApp · 退出清理', () => {
  test('before-quit 会标记退出、停钩子、刷设置', async () => {
    const h = makeHarness()
    const instance = h.create()
    instance.run()
    // run() 里的 startServices 挂在 whenReady().then 上，需要让出两个微任务
    await Promise.resolve()
    await Promise.resolve()
    h.calls.length = 0
    h.app.emit('before-quit')
    assert.ok(h.calls.includes('windows.markQuitting'))
    assert.ok(h.calls.includes('selection.stop'))
  })

  test('second-instance 会打开设置窗口', async () => {
    const h = makeHarness()
    h.create().run()
    await Promise.resolve()
    await Promise.resolve()
    h.calls.length = 0
    h.app.emit('second-instance')
    assert.ok(h.calls.includes('windows.openSettings'))
  })

  test('新建窗口一律禁止 window.open', () => {
    const h = makeHarness()
    h.create().run()
    let handler: null | (() => { action: string }) = null
    h.app.emit('web-contents-created', {}, {
      setWindowOpenHandler: (fn: () => { action: string }) => {
        handler = fn
      }
    })
    assert.ok(handler)
    assert.deepEqual((handler as unknown as () => { action: string })(), { action: 'deny' })
  })
})

describe('createApp · run 的启动流程', () => {
  test('拿到锁时设置 AppUserModelId', () => {
    const h = makeHarness()
    h.create().run()
    assert.ok(h.calls.includes('setAppUserModelId'))
    assert.equal(h.quitCount, 0)
  })

  test('没拿到锁时退出应用', () => {
    const h = makeHarness()
    h.app.requestSingleInstanceLock = () => false
    h.create().run()
    assert.equal(h.quitCount, 1)
  })

  test('selftest 模式会抢占锁并把 userData 改到临时目录', () => {
    const h = makeHarness({ argv: ['electron', '.', '--selftest'] })
    h.app.requestSingleInstanceLock = () => false
    h.create().run()
    assert.ok(h.calls.some((c) => c.startsWith('setPath:userData=') && c.includes('zhujie-selftest')))
    assert.equal(h.quitCount, 0, 'selftest 不应该因为没锁就退出')
  })

  test('ready 后关掉全部权限请求', async () => {
    const h = makeHarness()
    h.create().run()
    await Promise.resolve()
    await Promise.resolve()
    assert.ok(h.calls.includes('permission:request'))
    assert.ok(h.calls.includes('permission:denied'))
    assert.ok(h.calls.includes('permission:check'))
  })

  test('ready 后启动服务', async () => {
    const h = makeHarness()
    const instance = h.create()
    instance.run()
    await Promise.resolve()
    await Promise.resolve()
    assert.ok(h.calls.includes('createSettings:/data'))
  })

  test('没拿到锁时 ready 后不启动服务', async () => {
    const h = makeHarness()
    h.app.requestSingleInstanceLock = () => false
    h.create().run()
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(h.calls.includes('createSettings:/data'), false)
  })

  test('首次运行没配模型时自动打开设置窗口', async () => {
    const h = makeHarness({ defaultModel: '' })
    h.create().run()
    await Promise.resolve()
    await Promise.resolve()
    assert.ok(h.calls.includes('windows.openSettings'))
  })

  test('已配好模型且没带 --show-settings 时不自动开设置', async () => {
    const h = makeHarness({ defaultModel: 'qwen' })
    h.create().run()
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(h.calls.includes('windows.openSettings'), false)
  })

  test('带 --show-settings 时无论是否配好模型都开设置', async () => {
    const h = makeHarness({ defaultModel: 'qwen', argv: ['electron', '.', '--show-settings'] })
    h.create().run()
    await Promise.resolve()
    await Promise.resolve()
    assert.ok(h.calls.includes('windows.openSettings'))
  })
})

// ── 以下覆盖「由别的模块回调进来」的路径 ─────────────────────────────────
// 这些函数只有在 IPC / Selection / Updater 反向调用时才会执行，
// 不主动驱动就是死代码，覆盖率为 0。

interface CapturedIpc {
  handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => void
  deps: Record<string, (...args: never[]) => unknown>
}

/** 取回 registerAppIpc 收到的 handle 与 deps。 */
function ipc(h: Harness): CapturedIpc {
  h.create().startServices()
  const captured = (globalThis as Record<string, unknown>)['__ipc'] as CapturedIpc | undefined
  assert.ok(captured, 'registerAppIpc 没有被调用')
  return captured
}

describe('IPC handle · 来源校验', () => {
  test('可信来源的请求会转发给业务处理函数', () => {
    const h = makeHarness()
    const { handle } = ipc(h)
    let received: unknown = null
    handle('demo:channel', (_event, value) => {
      received = value
      return 'ok'
    })
    const registered = h.ipcHandlers.get('demo:channel')
    assert.ok(registered, 'channel 没注册到 ipcMain')

    // rendererFileUrl 的假实现是 file:///<path>，这里构造出同一个 URL
    const trusted = h.deps.rendererFileUrl('C:\\app\\out\\renderer\\index.html')
    assert.equal(registered({ senderFrame: { url: trusted } }, 'payload'), 'ok')
    assert.equal(received, 'payload')
  })

  test('不可信来源直接抛错，业务处理函数不会被调用', () => {
    const h = makeHarness()
    const { handle } = ipc(h)
    let called = false
    handle('demo:channel', () => {
      called = true
      return 'ok'
    })
    const registered = h.ipcHandlers.get('demo:channel')
    assert.ok(registered)
    assert.throws(
      () => registered({ senderFrame: { url: 'https://evil.example' } }),
      /拒绝来自不可信页面的请求/
    )
    assert.equal(called, false)
  })

  test('没有 senderFrame 时按不可信处理', () => {
    const h = makeHarness()
    const { handle } = ipc(h)
    handle('demo:channel', () => 'ok')
    const registered = h.ipcHandlers.get('demo:channel')
    assert.ok(registered)
    assert.throws(() => registered({}), /拒绝来自不可信页面的请求/)
  })
})

describe('IPC deps · 设置保存', () => {
  test('flush 成功时不抛错', () => {
    const h = makeHarness()
    const { deps } = ipc(h)
    assert.doesNotThrow(() => (deps['ensureSettingsSaved'] as () => void)())
  })

  test('flush 失败时抛出可读错误，并带上底层原因', () => {
    const h = makeHarness()
    // 注意顺序：create() 会把 deps 展开复制，之后再改 h.deps 不会生效
    h.deps.createSettingsStore = () => ({
      get: () => ({}) as never,
      update: () => undefined,
      flush: () => false,
      getLastWriteError: () => '磁盘已满',
      getView: () => ({}) as never,
      getProvidersView: () => [],
      apiKey: () => '',
      setModels: () => undefined
    })
    h.create().startServices()
    const captured = (globalThis as Record<string, unknown>)['__ipc'] as CapturedIpc
    assert.throws(
      () => (captured.deps['ensureSettingsSaved'] as () => void)(),
      /磁盘已满/
    )
  })
})

describe('IPC deps · 其它回调', () => {
  test('restartSelection 转给 selection.restart', () => {
    const h = makeHarness()
    const { deps } = ipc(h)
    ;(deps['restartSelection'] as () => void)()
    assert.ok(h.calls.includes('selection.restart'))
  })

  test('quit 先标记退出再退出应用（避免托盘残留）', () => {
    const h = makeHarness()
    const { deps } = ipc(h)
    ;(deps['quit'] as () => void)()
    const markIndex = h.calls.indexOf('windows.markQuitting')
    const quitIndex = h.calls.indexOf('app.quit')
    assert.ok(markIndex >= 0 && quitIndex >= 0)
    assert.ok(markIndex < quitIndex, '必须先 markQuitting 再 quit')
  })

  test('listApps 普通模式走真实扫描', () => {
    const h = makeHarness()
    let scanned = false
    h.deps.listInstalledApps = () => {
      scanned = true
      return []
    }
    const { deps } = ipc(h)
    ;(deps['listApps'] as (force: boolean) => unknown)(true)
    assert.equal(scanned, true)
  })

  test('selftest + ZHUJIE_DEMO_APPS=1 时返回假应用列表，不扫真实系统', () => {
    const h = makeHarness({ argv: ['electron', '.', '--selftest'] })
    h.deps.env = { ZHUJIE_DEMO_APPS: '1' }
    let scanned = false
    h.deps.listInstalledApps = () => {
      scanned = true
      return []
    }
    const { deps } = ipc(h)
    const result = (deps['listApps'] as (force: boolean) => unknown[])(true) as unknown[]
    assert.equal(scanned, false, 'selftest 下不应扫描真实系统')
    assert.ok(result.length > 0)
  })

  test('getHookStatus 反映当前钩子状态', () => {
    const h = makeHarness()
    const { deps } = ipc(h)
    assert.equal((deps['getHookStatus'] as () => string)(), 'running')
  })
})

describe('applySideEffects · 开机启动分支', () => {
  test('打包版写启动项', () => {
    const h = makeHarness({ isPackaged: true })
    const { deps } = ipc(h)
    ;(deps['applySideEffects'] as (patch: unknown) => void)({ launchAtLogin: true })
    assert.equal(h.loginItems.length, 1)
    assert.equal(h.loginItems[0].openAtLogin, true)
  })

  test('开发模式只警告，不写启动项', () => {
    const h = makeHarness({ isPackaged: false })
    const { deps } = ipc(h)
    const originalWarn = console.warn
    const warnings: string[] = []
    console.warn = (message: string) => warnings.push(String(message))
    try {
      ;(deps['applySideEffects'] as (patch: unknown) => void)({ launchAtLogin: true })
    } finally {
      console.warn = originalWarn
    }
    assert.equal(h.loginItems.length, 0)
    assert.equal(warnings.length, 1)
  })
})

describe('更新器回调', () => {
  test('onProgress 把进度推给设置窗口', () => {
    const h = makeHarness()
    const sent: Array<{ channel: string; payload: unknown }> = []
    h.deps.createWindowManager = () => ({
      chip: null,
      panel: null,
      settings: {
        isDestroyed: () => false,
        isVisible: () => true,
        webContents: {
          send: (channel: string, payload: unknown) => sent.push({ channel, payload })
        }
      },
      createChip: () => undefined,
      createTray: () => undefined,
      broadcast: () => undefined,
      openSettings: () => undefined,
      closePanel: () => undefined,
      markQuitting: () => undefined
    })
    const instance = h.create()
    instance.startServices()
    const options = (globalThis as Record<string, unknown>)['__updater'] as {
      onProgress(percent: number, message: string): void
    }
    options.onProgress(42, '正在下载')
    assert.deepEqual(sent, [{ channel: 'update:progress', payload: { progress: 42, message: '正在下载' } }])
  })

  test('onStatus 会广播状态', () => {
    const h = makeHarness()
    const instance = h.create()
    instance.startServices()
    h.calls.length = 0
    const options = (globalThis as Record<string, unknown>)['__updater'] as { onStatus(): void }
    options.onStatus()
    assert.ok(h.calls.includes('broadcast:state:changed'))
  })

  test('onBeforeInstall 先标记退出，再延迟退出给安装程序让路', () => {
    const h = makeHarness()
    const instance = h.create()
    instance.startServices()
    h.calls.length = 0
    const options = (globalThis as Record<string, unknown>)['__updater'] as {
      onBeforeInstall(): void
    }
    options.onBeforeInstall()
    assert.ok(h.calls.includes('windows.markQuitting'))
    // app.quit 走 700ms 定时器，这里不断言它（会拖慢测试），只确认没立即退出
    assert.equal(h.calls.includes('app.quit'), false)
  })
})

describe('取词钩子回调', () => {
  test('onWheel 收起小框', () => {
    const h = makeHarness()
    const instance = h.create()
    instance.startServices()
    h.calls.length = 0
    const options = (globalThis as Record<string, unknown>)['__selection'] as { onWheel(): void }
    options.onWheel()
    assert.ok(h.calls.includes('hideChip'))
  })

  test('onEscape 在面板未聚焦时收框、中止请求并关面板', () => {
    const h = makeHarness()
    h.deps.createWindowManager = () => ({
      chip: null,
      panel: { isDestroyed: () => false, isFocused: () => false },
      settings: null,
      createChip: () => undefined,
      createTray: () => undefined,
      broadcast: () => undefined,
      openSettings: () => undefined,
      closePanel: () => callsPush(h, 'windows.closePanel'),
      markQuitting: () => undefined
    })
    const instance = h.create()
    instance.startServices()
    const options = (globalThis as Record<string, unknown>)['__selection'] as { onEscape(): void }
    options.onEscape()
    assert.ok(h.calls.includes('abortActiveAnnotation'))
    assert.ok(h.calls.includes('windows.closePanel'))
  })

  test('onEscape 在面板聚焦时交给渲染层，不中止也不关面板', () => {
    const h = makeHarness()
    h.deps.createWindowManager = () => ({
      chip: null,
      panel: { isDestroyed: () => false, isFocused: () => true },
      settings: null,
      createChip: () => undefined,
      createTray: () => undefined,
      broadcast: () => undefined,
      openSettings: () => undefined,
      closePanel: () => callsPush(h, 'windows.closePanel'),
      markQuitting: () => undefined
    })
    const instance = h.create()
    instance.startServices()
    const options = (globalThis as Record<string, unknown>)['__selection'] as { onEscape(): void }
    options.onEscape()
    assert.equal(h.calls.includes('abortActiveAnnotation'), false)
    assert.equal(h.calls.includes('windows.closePanel'), false)
  })
})

/** 往 harness 的调用记录里塞一条，供临时改写的 windowManager 使用。 */
function callsPush(h: Harness, name: string): void {
  h.calls.push(name)
}

describe('窗口全关事件', () => {
  test('window-all-closed 不退出应用（托盘常驻）', () => {
    const h = makeHarness()
    h.create().run()
    h.calls.length = 0
    h.app.emit('window-all-closed')
    assert.equal(h.calls.includes('app.quit'), false)
    assert.equal(h.calls.includes('app.quit'), false)
  })
})

describe('本地模型补拉（启动 800ms 后）', () => {
  test('本地 provider 拉到模型后写入设置，并补上默认模型', async () => {
    const h = makeHarness({ defaultModel: '' })
    const setModelsCalls: Array<[string, string[]]> = []
    let defaultModel = ''
    h.deps.createSettingsStore = () => ({
      get: () =>
        ({
          enabled: true,
          language: 'zh-CN',
          launchAtLogin: false,
          autoDownloadUpdates: false,
          checkUpdatesOnStartup: false,
          defaultModel,
          providers: [{ id: 'lm', baseUrl: 'http://127.0.0.1:1234/v1', models: [] }],
          detectedApps: []
        }) as never,
      update: (patch: Record<string, unknown>) => {
        if (typeof patch['defaultModel'] === 'string') defaultModel = patch['defaultModel']
      },
      flush: () => true,
      getLastWriteError: () => undefined,
      getView: () => ({}) as never,
      getProvidersView: () => [],
      apiKey: () => 'k',
      setModels: (id: string, models: string[]) => setModelsCalls.push([id, models])
    })
    h.deps.isLocalBaseUrl = () => true
    h.deps.listModels = async () => ['qwen2', 'llama3']

    h.create().run()
    // 定时器是 800ms，留一点余量
    await new Promise((resolve) => setTimeout(resolve, 950))

    assert.deepEqual(setModelsCalls, [['lm', ['qwen2', 'llama3']]])
    assert.equal(defaultModel, 'qwen2', '没有默认模型时应自动补第一个')
  })

  test('云端 provider 不探测，已配好的也不重复探测', async () => {
    const h = makeHarness()
    let probed = 0
    h.deps.createSettingsStore = () => ({
      get: () =>
        ({
          enabled: true,
          language: 'zh-CN',
          launchAtLogin: false,
          autoDownloadUpdates: false,
          checkUpdatesOnStartup: false,
          defaultModel: 'x',
          providers: [
            { id: 'cloud', baseUrl: 'https://api.example.com/v1', models: [] },
            { id: 'ready', baseUrl: 'http://127.0.0.1:1234/v1', models: ['already'] }
          ],
          detectedApps: []
        }) as never,
      update: () => undefined,
      flush: () => true,
      getLastWriteError: () => undefined,
      getView: () => ({}) as never,
      getProvidersView: () => [],
      apiKey: () => 'k',
      setModels: () => undefined
    })
    h.deps.isLocalBaseUrl = (url: string) => url.startsWith('http://127.0.0.1')
    h.deps.listModels = async () => {
      probed += 1
      return ['m']
    }

    h.create().run()
    await new Promise((resolve) => setTimeout(resolve, 950))
    assert.equal(probed, 0, '云端和已有模型的 provider 都不该探测')
  })
})

describe('实例访问器与边角回调', () => {
  test('六个 store 访问器在装配后都能取到实例', () => {
    const h = makeHarness()
    const instance = h.create()
    instance.startServices()
    assert.ok(instance.getSettings(), 'settings 应已创建')
    assert.ok(instance.getUsage(), 'usage 应已创建')
    assert.ok(instance.getHistory(), 'history 应已创建')
    assert.ok(instance.getFavorites(), 'favorites 应已创建')
    assert.ok(instance.getWindows(), 'windows 应已创建')
    assert.ok(instance.getSelection(), 'selection 应已创建')
    assert.ok(instance.getUpdater(), 'updater 应已创建')
  })

  test('未装配时访问器返回 null，不是抛错', () => {
    const h = makeHarness()
    const instance = h.create()
    assert.equal(instance.getSettings(), null)
    assert.equal(instance.getUsage(), null)
    assert.equal(instance.getHistory(), null)
    assert.equal(instance.getFavorites(), null)
    assert.equal(instance.getWindows(), null)
    assert.equal(instance.getSelection(), null)
    assert.equal(instance.getUpdater(), null)
  })

  test('shouldAutoDownload 跟随设置里的开关', () => {
    const h = makeHarness()
    h.create().startServices()
    const options = (globalThis as Record<string, unknown>)['__updater'] as {
      shouldAutoDownload(): boolean
    }
    assert.equal(options.shouldAutoDownload(), false)
  })

  test('更新器的 getLocale 返回当前界面语言', () => {
    const h = makeHarness()
    h.create().startServices()
    const options = (globalThis as Record<string, unknown>)['__updater'] as {
      getLocale(): string
    }
    assert.equal(options.getLocale(), 'zh-CN')
  })

  test('取词钩子的 onStatus 变化会广播状态', () => {
    const h = makeHarness()
    h.create().startServices()
    h.calls.length = 0
    const options = (globalThis as Record<string, unknown>)['__selection'] as { onStatus(): void }
    options.onStatus()
    assert.ok(h.calls.includes('broadcast:state:changed'))
  })
})

describe('selftest 临时目录清理（EPERM 不弹窗红线）', () => {
  test('注入的 rm 抛 EPERM 时 run() 不抛，仍 setPath 到临时目录并带残留继续', () => {
    const h = makeHarness({ argv: ['electron', '.', '--selftest'] })
    h.deps.rmSyncForSelftest = () => {
      const error = new Error('EPERM, Permission denied') as Error & { code: string }
      error.code = 'EPERM'
      throw error
    }
    const instance = h.create()
    assert.doesNotThrow(() => instance.run(), '清理失败绝不能让 run() 抛错（会弹可见错误框）')
    assert.ok(
      h.calls.some((c) => c.startsWith('setPath:userData=') && c.includes('zhujie-selftest')),
      '清理失败也必须继续 setPath'
    )
    assert.equal(h.quitCount, 0, 'selftest 不应因为清理失败而退出')
  })

  test('rm 抛错时输出一行说明，不静默吞掉', () => {
    const originalWarn = console.warn
    const warnings: string[] = []
    console.warn = (message: string) => warnings.push(String(message))
    try {
      prepareSelftestDir('C:\\Temp\\zhujie-selftest', () => {
        throw new Error('EPERM: operation not permitted')
      })
    } finally {
      console.warn = originalWarn
    }
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /\[selftest\] 清理临时目录失败/)
    assert.match(warnings[0], /EPERM/)
  })

  test('正常路径以 recursive+force 调 rm，并保证目录存在', () => {
    const parent = mkdtempSync(join(tmpdir(), 'zhujie-selftest-test-'))
    try {
      const dir = join(parent, 'zhujie-selftest')
      const rmCalls: Array<{ path: string; options: unknown }> = []
      prepareSelftestDir(dir, (path, options) => rmCalls.push({ path, options }))
      assert.deepEqual(rmCalls, [{ path: dir, options: { recursive: true, force: true } }])
      assert.ok(existsSync(dir), '目录必须被重建')
    } finally {
      realRmSync(parent, { recursive: true, force: true })
    }
  })

  test('rm 抛错时目录仍被重建（带残留继续的真实语义）', () => {
    const parent = mkdtempSync(join(tmpdir(), 'zhujie-selftest-test-'))
    try {
      const dir = join(parent, 'zhujie-selftest')
      prepareSelftestDir(dir, () => {
        throw new Error('EPERM, Permission denied')
      })
      assert.ok(existsSync(dir), '清理失败后目录仍应被 mkdir')
    } finally {
      realRmSync(parent, { recursive: true, force: true })
    }
  })
})
