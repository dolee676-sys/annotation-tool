/**
 * `src/main/appBootstrapServices.ts`（服务创建与接线）单元测试。
 *
 * 行为契约：tests/appBootstrap.test.ts 仍然锁定整条 createApp 装配线的
 * 顺序与回调；本文件针对迁出的服务创建块本身，覆盖装配层测试不便
 * 精确断言的细节：store 目录、加解密适配器的每个分支、开机自启、
 * 更新器/取词钩子的回调接线、IPC 接线表内容与自测假应用列表。
 *
 * 不测什么：真实窗口、真实磁盘、真实 700ms 定时器（由 npm run selftest 覆盖）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createServices,
  type AppEntryLike,
  type CreatedServices,
  type ServicesContext,
  type ServicesHooks
} from '../src/main/appBootstrapServices.ts'
import type { SelectionHandlers } from '../src/main/selectionCore.ts'
import type { UpdateManagerOptions } from '../src/main/updates.ts'

interface Harness {
  /** 直接暴露给用例：需要在 create() 之前替换某个依赖时改这里。 */
  ctx: ServicesContext
  hooks: ServicesHooks
  calls: string[]
  loginItems: Array<{ openAtLogin: boolean; path: string; args: string[] }>
  progressSends: Array<{ channel: string; payload: unknown }>
  ipcCaptured: { handle: unknown; deps: Record<string, unknown> } | null
  annotationDeps: Record<string, unknown> | null
  windowManagerCallbacks: {
    onEnableToggle: (v: boolean) => void
    isEnabled: () => boolean
    getLocale: () => string
  }
  updaterOptions: UpdateManagerOptions
  selectionOptions: SelectionHandlers
  crypto: { encrypt(v: string): string; decrypt(v: string): string }
  create(): CreatedServices
}

/** 极简假装配：只记录调用与回调，供用例反向驱动。 */
function makeHarness(seed: {
  isPackaged?: boolean
  enabled?: boolean
  launchAtLogin?: boolean
  encryptionAvailable?: boolean
  argv?: string[]
  env?: Record<string, string | undefined>
  panelFocused?: boolean
  settingsWindowVisible?: boolean
} = {}): Harness {
  const calls: string[] = []
  const loginItems: Array<{ openAtLogin: boolean; path: string; args: string[] }> = []
  const progressSends: Array<{ channel: string; payload: unknown }> = []
  let ipcCaptured: Harness['ipcCaptured'] = null
  let annotationDeps: Harness['annotationDeps'] = null
  // 声明与 createUpdater/createSelection 的选项类型同源：断言不必再从 any 形状出发。
  let updaterOptions!: UpdateManagerOptions
  let selectionOptions!: SelectionHandlers
  let crypto: Harness['crypto'] | null = null
  let windowManagerCallbacks: {
    onEnableToggle: (v: boolean) => void
    isEnabled: () => boolean
    getLocale: () => string
  } | null = null

  const settingsData: Record<string, unknown> = {
    enabled: seed.enabled ?? true,
    language: 'zh-CN',
    launchAtLogin: seed.launchAtLogin ?? false,
    autoDownloadUpdates: false,
    defaultModel: 'mock'
  }

  const ctx: ServicesContext = {
    app: {
      getPath: (name: string) => (name === 'userData' ? '/data' : 'C:\\Temp'),
      getVersion: () => '0.1.48',
      isPackaged: seed.isPackaged ?? false,
      setAccessibilitySupportEnabled: () => calls.push('setAccessibilitySupportEnabled'),
      setLoginItemSettings: (settings) => loginItems.push(settings),
      quit: () => calls.push('app.quit')
    },
    safeStorage: {
      isEncryptionAvailable: () => seed.encryptionAvailable ?? true,
      encryptString: (plain: string) => Buffer.from(`enc:${plain}`),
      decryptString: (buf: Buffer) => buf.toString().replace(/^enc:/, '')
    },
    argv: seed.argv ?? ['electron', '.'],
    env: seed.env ?? {},
    execPath: 'C:\\Apps\\zhujie.exe',

    createSettingsStore: (path, c) => {
      calls.push(`createSettings:${path}`)
      crypto = c
      return {
        get: () => settingsData as never,
        update: () => undefined,
        flush: () => true,
        getLastWriteError: () => undefined,
        getView: () => ({}) as never,
        getProvidersView: () => [],
        apiKey: () => 'key',
        setModels: () => undefined
      }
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
      windowManagerCallbacks = { onEnableToggle, isEnabled, getLocale }
      return {
        chip: null,
        panel: { isDestroyed: () => false, isFocused: () => seed.panelFocused ?? false },
        settings: seed.settingsWindowVisible
          ? {
              isDestroyed: () => false,
              isVisible: () => true,
              webContents: {
                send: (channel: string, payload: unknown) =>
                  progressSends.push({ channel, payload })
              }
            }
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
      updaterOptions = options
      return {
        getStatus: () => ({ phase: 'idle' }),
        readApplyResult: () => null,
        reportApplyResult: () => calls.push('updater.reportApplyResult'),
        check: async () => undefined,
        download: async () => undefined
      }
    },
    createSelection: (options) => {
      calls.push('createSelection')
      selectionOptions = options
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
      ipcCaptured = { handle, deps: deps as Record<string, unknown> }
    },
    initAnnotationFlow: (deps) => {
      calls.push('initAnnotationFlow')
      annotationDeps = deps as Record<string, unknown>
    },
    handleSelection: () => calls.push('handleSelection'),
    handleMouseDown: () => calls.push('handleMouseDown'),
    hideChip: () => calls.push('hideChip'),
    abortActiveAnnotation: () => calls.push('abortActiveAnnotation'),
    listInstalledApps: () => {
      calls.push('listInstalledApps')
      return []
    }
  }

  const hooks: ServicesHooks = {
    setEnabled: (enabled) => calls.push(`hooks.setEnabled:${enabled}`),
    uiLocale: () => {
      calls.push('hooks.uiLocale')
      return 'zh-CN' as never
    },
    broadcastState: () => calls.push('hooks.broadcastState'),
    promptUpdateDownload: (latest) => calls.push(`hooks.promptUpdateDownload:${latest}`),
    mt: () => {
      calls.push('hooks.mt')
      return ''
    },
    state: () => ({}) as never,
    applySideEffects: () => calls.push('hooks.applySideEffects'),
    ensureSettingsSaved: () => calls.push('hooks.ensureSettingsSaved'),
    handle: () => calls.push('handle')
  }

  return {
    ctx,
    hooks,
    calls,
    loginItems,
    progressSends,
    get ipcCaptured() {
      return ipcCaptured
    },
    get annotationDeps() {
      return annotationDeps
    },
    get windowManagerCallbacks() {
      return windowManagerCallbacks as NonNullable<Harness['windowManagerCallbacks']>
    },
    get updaterOptions() {
      return updaterOptions
    },
    get selectionOptions() {
      return selectionOptions
    },
    get crypto() {
      return crypto as Harness['crypto']
    },
    create: () => createServices(ctx, hooks)
  }
}

/** 只挑「服务创建」相关的调用记录，过滤掉 hooks 回调触发的杂项。 */
function creationCalls(h: Harness): string[] {
  return h.calls.filter((c) =>
    /^(configureLogger|createSettings|createUsage|createHistory|createFavorite|createWindows|createUpdater|createSelection|initAnnotationFlow|registerAppIpc)/.test(c)
  )
}

describe('createServices · 创建顺序与目录', () => {
  test('logger 先于 store，全部服务按原顺序创建且都在 userData 目录', () => {
    const h = makeHarness()
    h.create()
    assert.deepEqual(creationCalls(h), [
      'configureLogger:/data',
      'createSettings:/data',
      'createUsage:/data',
      'createHistory:/data',
      'createFavorite:/data',
      'createWindows',
      'createUpdater',
      'createSelection',
      'initAnnotationFlow',
      'registerAppIpc'
    ])
  })

  test('窗口先建小框再建托盘', () => {
    const h = makeHarness()
    h.create()
    assert.deepEqual(
      h.calls.filter((c) => c.startsWith('windows.create')),
      ['windows.createChip', 'windows.createTray']
    )
  })

  test('辅助功能开关在 store 之前设置且只设置一次', () => {
    const h = makeHarness()
    h.create()
    assert.equal(
      h.calls.filter((c) => c === 'setAccessibilitySupportEnabled').length,
      1
    )
    assert.ok(
      h.calls.indexOf('setAccessibilitySupportEnabled') < h.calls.indexOf('createSettings:/data')
    )
  })

  test('辅助功能开关抛错（平台不支持）不阻断装配', () => {
    const h = makeHarness()
    h.ctx.app.setAccessibilitySupportEnabled = () => {
      throw new Error('not supported')
    }
    const created = h.create()
    assert.ok(created.settings, 'store 仍应被创建')
    assert.ok(created.windows, '窗口仍应被创建')
  })
})

describe('createServices · 返回值', () => {
  test('七个服务实例全部通过返回值交回装配层', () => {
    const created = makeHarness().create()
    assert.ok(created.settings)
    assert.ok(created.usage)
    assert.ok(created.history)
    assert.ok(created.favorites)
    assert.ok(created.windows)
    assert.ok(created.updater)
    assert.ok(created.selection)
  })
})

describe('createServices · API Key 加解密适配器', () => {
  test('系统安全存储不可用时加密直接抛错，不降级存明文', () => {
    const h = makeHarness({ encryptionAvailable: false })
    h.create()
    assert.throws(() => h.crypto.encrypt('sk-1'), /系统安全存储不可用/)
  })

  test('安全存储可用时加密产出 enc: + base64', () => {
    const h = makeHarness()
    h.create()
    assert.equal(h.crypto.encrypt('sk-1'), `enc:${Buffer.from('enc:sk-1').toString('base64')}`)
  })

  test('解密支持 enc: 与 plain: 前缀，无法识别的格式解密成空串', () => {
    const h = makeHarness()
    h.create()
    assert.equal(h.crypto.decrypt(`enc:${Buffer.from('enc:hello').toString('base64')}`), 'hello')
    assert.equal(h.crypto.decrypt(`plain:${Buffer.from('world').toString('base64')}`), 'world')
    assert.equal(h.crypto.decrypt('garbage'), '')
  })
})

describe('createServices · 开机自启', () => {
  test('打包版且设置为开时写启动项，带 --hidden', () => {
    const h = makeHarness({ isPackaged: true, launchAtLogin: true })
    h.create()
    assert.deepEqual(h.loginItems, [
      { openAtLogin: true, path: 'C:\\Apps\\zhujie.exe', args: ['--hidden'] }
    ])
  })

  test('开发模式不写启动项', () => {
    const h = makeHarness({ isPackaged: false, launchAtLogin: true })
    h.create()
    assert.deepEqual(h.loginItems, [])
  })

  test('设置为关时不写启动项', () => {
    const h = makeHarness({ isPackaged: true, launchAtLogin: false })
    h.create()
    assert.deepEqual(h.loginItems, [])
  })
})

describe('createServices · 窗口回调接线', () => {
  test('isEnabled 读最新设置，onEnableToggle 转给 hooks.setEnabled，getLocale 转给 hooks.uiLocale', () => {
    const h = makeHarness({ enabled: true })
    h.create()
    const wm = h.windowManagerCallbacks
    assert.equal(wm.isEnabled(), true)
    h.calls.length = 0
    wm.onEnableToggle(false)
    assert.ok(h.calls.includes('hooks.setEnabled:false'))
    wm.getLocale()
    assert.ok(h.calls.includes('hooks.uiLocale'))
  })
})

describe('createServices · 更新器接线', () => {
  test('onProgress 把进度推给设置窗口，onStatus/onAvailable/getLocale/shouldAutoDownload 对齐 hooks 与设置', () => {
    const h = makeHarness({ settingsWindowVisible: true })
    h.create()
    // 选项类型就是 UpdateManagerOptions，不需要再编一份形状来断言。
    const options = h.updaterOptions
    assert.equal(options.currentVersion, '0.1.48')
    options.onProgress(42, '正在下载')
    assert.deepEqual(h.progressSends, [
      { channel: 'update:progress', payload: { progress: 42, message: '正在下载' } }
    ])
    h.calls.length = 0
    options.onStatus({ phase: 'idle', currentVersion: '0.1.48' })
    assert.ok(h.calls.includes('hooks.broadcastState'))
    options.onAvailable('0.1.50', 'https://example.com/release')
    assert.ok(h.calls.includes('hooks.promptUpdateDownload:0.1.50'))
    assert.equal(options.getLocale(), 'zh-CN')
    assert.equal(options.shouldAutoDownload(), false)
  })

  test('readApplyResult 有结果时上报，无结果不上报', () => {
    const h = makeHarness()
    h.create()
    assert.equal(h.calls.includes('updater.reportApplyResult'), false, '假更新器无待上报结果')
  })

  test('readApplyResult 返回结果时立即调用 reportApplyResult', () => {
    const h = makeHarness()
    const original = h.ctx.createUpdater
    h.ctx.createUpdater = (options) => {
      const updater = original(options)
      return {
        ...updater,
        readApplyResult: () => ({ ok: true, message: 'done' })
      }
    }
    h.create()
    assert.ok(h.calls.includes('updater.reportApplyResult'))
  })

  test('onBeforeInstall 先标记退出，不立即退出（真实退出走 700ms 定时器）', () => {
    const h = makeHarness()
    h.create()
    h.calls.length = 0
    ;(h.updaterOptions['onBeforeInstall'] as () => void)()
    assert.ok(h.calls.includes('windows.markQuitting'))
    assert.equal(h.calls.includes('app.quit'), false)
  })
})

describe('createServices · 取词钩子接线', () => {
  test('onWheel 收起小框；onEscape 在面板未聚焦时中止请求并关面板', () => {
    const h = makeHarness({ panelFocused: false })
    h.create()
    const options = h.selectionOptions
    h.calls.length = 0
    options.onWheel()
    assert.ok(h.calls.includes('hideChip'))
    options.onEscape()
    assert.ok(h.calls.includes('abortActiveAnnotation'))
    assert.ok(h.calls.includes('windows.closePanel'))
    options.onStatus('running')
    assert.ok(h.calls.includes('hooks.broadcastState'))
  })

  test('onEscape 在面板聚焦时交给渲染层，不中止也不关面板', () => {
    const h = makeHarness({ panelFocused: true })
    h.create()
    const options = h.selectionOptions
    h.calls.length = 0
    options.onEscape()
    assert.equal(h.calls.includes('abortActiveAnnotation'), false)
    assert.equal(h.calls.includes('windows.closePanel'), false)
  })

  test('enabled 为 true 时启动钩子', () => {
    const h = makeHarness({ enabled: true })
    h.create()
    assert.ok(h.calls.includes('selection.start'))
  })

  test('enabled 为 false 时不启动钩子', () => {
    const h = makeHarness({ enabled: false })
    h.create()
    assert.equal(h.calls.includes('selection.start'), false)
  })
})

describe('createServices · 注解流程与 IPC 接线', () => {
  test('initAnnotationFlow 收到创建好的服务实例与 hooks 回调', () => {
    const h = makeHarness()
    const created = h.create()
    const deps = h.annotationDeps as Record<string, unknown>
    assert.equal(deps['settings'], created.settings)
    assert.equal(deps['usage'], created.usage)
    assert.equal(deps['history'], created.history)
    assert.equal(deps['favorites'], created.favorites)
    assert.equal(deps['windows'], created.windows)
    assert.equal(typeof deps['uiLocale'], 'function')
    assert.equal(typeof deps['broadcastState'], 'function')
  })

  test('registerAppIpc 收到信任 handle 与完整接线表，listApps 普通模式走真实扫描', () => {
    const h = makeHarness()
    h.create()
    const ipc = h.ipcCaptured as NonNullable<Harness['ipcCaptured']>
    assert.equal(typeof ipc.handle, 'function')
    const deps = ipc.deps as Record<string, unknown>
    for (const key of [
      'settings', 'usage', 'history', 'favorites', 'windows', 'updater',
      'uiLocale', 'mt', 'state', 'broadcastState', 'applySideEffects',
      'ensureSettingsSaved', 'getHookStatus', 'restartSelection', 'listApps', 'quit'
    ]) {
      assert.ok(key in deps, `接线表缺少 ${key}`)
    }
    assert.equal((deps['getHookStatus'] as () => string)(), 'running')
    h.calls.length = 0
    ;(deps['restartSelection'] as () => void)()
    assert.ok(h.calls.includes('selection.restart'))
    h.calls.length = 0
    ;(deps['listApps'] as (force: boolean) => unknown)(true)
    assert.ok(h.calls.includes('listInstalledApps'))
  })

  test('selftest + ZHUJIE_DEMO_APPS=1 时 listApps 返回假应用列表，不扫真实系统', () => {
    const h = makeHarness({
      argv: ['electron', '.', '--selftest'],
      env: { ZHUJIE_DEMO_APPS: '1' }
    })
    h.create()
    const deps = (h.ipcCaptured as NonNullable<Harness['ipcCaptured']>).deps as Record<string, unknown>
    h.calls.length = 0
    const result = (deps['listApps'] as (force: boolean) => AppEntryLike[])(true)
    assert.equal(h.calls.includes('listInstalledApps'), false, 'selftest 下不应扫描真实系统')
    assert.ok(result.length >= 6)
    assert.equal(result[0].processName, 'chrome.exe')
  })

  test('quit 先标记退出再退出应用（避免托盘残留）', () => {
    const h = makeHarness()
    h.create()
    const deps = (h.ipcCaptured as NonNullable<Harness['ipcCaptured']>).deps as Record<string, unknown>
    h.calls.length = 0
    ;(deps['quit'] as () => void)()
    const markIndex = h.calls.indexOf('windows.markQuitting')
    const quitIndex = h.calls.indexOf('app.quit')
    assert.ok(markIndex >= 0 && quitIndex >= 0)
    assert.ok(markIndex < quitIndex, '必须先 markQuitting 再 quit')
  })

  test('hooks.ensureSettingsSaved / hooks.applySideEffects 被原样接进接线表', () => {
    const h = makeHarness()
    h.create()
    const deps = (h.ipcCaptured as NonNullable<Harness['ipcCaptured']>).deps as Record<string, unknown>
    h.calls.length = 0
    ;(deps['ensureSettingsSaved'] as () => void)()
    ;(deps['applySideEffects'] as (patch: unknown) => void)({})
    assert.ok(h.calls.includes('hooks.ensureSettingsSaved'))
    assert.ok(h.calls.includes('hooks.applySideEffects'))
  })
})
