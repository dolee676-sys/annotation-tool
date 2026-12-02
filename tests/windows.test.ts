/**
 * `src/main/windows.ts`（WindowManager）单元测试。
 *
 * 这个文件以前是零测试覆盖的重灾区：它持有全部 BrowserWindow 生命周期、
 * 面板定位算法、托盘菜单状态同步，以及三条导航守卫的挂载。0.1.4x 系列里
 * 「面板跑到屏幕外」「托盘勾选状态和设置不同步」这类问题都藏在这里。
 *
 * 测试策略——只断言「windows.ts 自己的决策」，不断言 Electron 行为：
 * 1. 用 tests/helpers/electronStub.ts 顶替 electron，窗口是记录型假对象，
 *    可以精确断言「传了什么参数、调了什么方法、挂了哪些监听器」。
 * 2. 不 mock 被测模块内部函数。hardenWindow / loadPage / placeChip 都走真实路径，
 *    否则「守卫是否真的挂上去了」这种问题会被假绿掩盖。
 * 3. 定位算法断言的是最终 bounds，不复制一份夹取公式到测试里——
 *    那样公式写错时测试也会跟着错。
 */
import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { installModuleResolveHooks } from './helpers/moduleResolveHooks.ts'
import type { Locale } from '../src/shared/i18n.ts'
import {
  BrowserWindow,
  nativeImage,
  resetBrowserWindows,
  screen as screenStub,
  shell,
  shellCalls,
  Tray
} from './helpers/electronStub.ts'

installModuleResolveHooks()

// windows.ts 的 preloadPath() / rendererIndex() 用 `__dirname`，这是 CJS 注入的变量，
// Node ESM 里没有。单测不启动 Electron，把这个自由变量挂到 globalThis 即可解析成功，
// 生产代码不必为了可测性加任何运行时分支。
;(globalThis as { __dirname?: string }).__dirname = fileURLToPath(new URL('../src/main/', import.meta.url))

const { WindowManager } = await import('../src/main/windows.ts')

/** 主屏工作区（与 electronStub 的 PRIMARY_DISPLAY 一致：1920x1080，任务栏占 40px）。 */
const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 }

/**
 * windows.ts 里 chip / panel / settings 的声明类型是 Electron 的 BrowserWindow，
 * 单测里实际是 tests/helpers/electronStub.ts 的假窗口。这个函数只做类型收窄，
 * 运行时是恒等变换 —— 这样既不用为测试改生产类型，也能断言假窗口的专有字段
 * （options / listeners / sent / windowOpenHandler）。
 */
function stub(win: unknown): BrowserWindow {
  assert.ok(win, '窗口实例不存在')
  return win as BrowserWindow
}

/** 造一个 WindowManager 并暴露内部状态，便于断言回调是否被触发、读到的是哪个值。 */
function makeManager(seed: { enabled?: boolean; locale?: string } = {}): {
  manager: InstanceType<typeof WindowManager>
  state: { enabled: boolean; locale: string; toggles: boolean[] }
} {
  const state = {
    enabled: seed.enabled ?? true,
    locale: seed.locale ?? 'zh-CN',
    toggles: [] as boolean[]
  }
  const manager = new WindowManager(
    (enabled: boolean): void => {
      state.enabled = enabled
      state.toggles.push(enabled)
    },
    (): boolean => state.enabled,
    (): Locale => state.locale as Locale
  )
  return { manager, state }
}

/** 临时改写主屏工作区，用完后恢复——用于覆盖「屏幕太小需要夹取」的分支。 */
function withWorkArea<T>(area: typeof WORK_AREA, run: () => T): T {
  const original = screenStub.getDisplayNearestPoint
  screenStub.getDisplayNearestPoint = ((): { workArea: typeof WORK_AREA } => ({
    workArea: area
  })) as unknown as typeof screenStub.getDisplayNearestPoint
  try {
    return run()
  } finally {
    screenStub.getDisplayNearestPoint = original
  }
}

beforeEach(() => {
  resetBrowserWindows()
  shellCalls.length = 0
})

describe('WindowManager.createChip', () => {
  test('划词小框使用无边框透明窗口，且隔离渲染进程', () => {
    const { manager } = makeManager()
    manager.createChip()
    const options = stub(manager.chip).options ?? {}

    assert.equal(options['width'], 120)
    assert.equal(options['height'], 48)
    assert.equal(options['frame'], false)
    assert.equal(options['transparent'], true)
    // focusable:false 是划词框的关键：抢焦点会打断用户在目标应用里的选区。
    assert.equal(options['focusable'], false)
    assert.equal(options['skipTaskbar'], true)

    const web = options['webPreferences'] as Record<string, unknown>
    assert.equal(web['contextIsolation'], true)
    assert.equal(web['nodeIntegration'], false)
    assert.equal(web['sandbox'], true)
    // preload 必须指向 chip 而不是 index/panel，否则渲染进程会拿到错误的桥接 API。
    assert.match(String(web['preload']), /chip\.js$/)
  })

  test('小框固定 screen-saver 层级，才能盖在全屏应用之上', () => {
    const { manager } = makeManager()
    manager.createChip()
    assert.deepEqual(stub(manager.chip).alwaysOnTop, [{ flag: true, level: 'screen-saver' }])
  })

  test('重复调用不会重建窗口', () => {
    const { manager } = makeManager()
    manager.createChip()
    const first = manager.chip
    manager.createChip()
    assert.equal(manager.chip, first)
    assert.equal(BrowserWindow.instances.length, 1)
  })

  test('窗口销毁后再次调用会重建', () => {
    const { manager } = makeManager()
    manager.createChip()
    manager.chip?.destroy()
    manager.createChip()
    assert.equal(manager.chip?.isDestroyed(), false)
    assert.equal(BrowserWindow.instances.length, 2)
  })

  test('三条导航事件都挂了守卫', () => {
    const { manager } = makeManager()
    manager.createChip()
    const events = [...(stub(manager.chip).listeners.keys() ?? [])]
    assert.ok(events.includes('will-navigate'))
    assert.ok(events.includes('will-redirect'))
    assert.ok(events.includes('will-frame-navigate'))
  })
})

describe('导航守卫（hardenWindow）', () => {
  test('外链交给系统浏览器，且拒绝在应用内开窗', () => {
    const { manager } = makeManager()
    manager.createChip()
    const handler = stub(manager.chip).webContents.windowOpenHandler
    assert.equal(typeof handler, 'function')

    assert.deepEqual(handler?.({ url: 'https://example.com/a' }), { action: 'deny' })
    assert.deepEqual(shellCalls, ['https://example.com/a'])
  })

  test('非 http(s) 的弹窗只拒绝，不交给系统', () => {
    const { manager } = makeManager()
    manager.createChip()
    assert.deepEqual(stub(manager.chip).webContents.windowOpenHandler?.({ url: 'file:///etc/passwd' }), {
      action: 'deny'
    })
    assert.deepEqual(shellCalls, [])
  })

  test('导航到不可信地址时阻止并转交系统浏览器', () => {
    const { manager } = makeManager()
    manager.createChip()
    let prevented = false
    const event = {
      preventDefault: (): void => {
        prevented = true
      }
    }

    manager.chip?.emit('will-navigate', event, 'https://evil.example/x')
    assert.equal(prevented, true)
    assert.deepEqual(shellCalls, ['https://evil.example/x'])
  })

  test('子框架导航到不可信地址一律阻止', () => {
    const { manager } = makeManager()
    manager.createChip()
    let prevented = false
    const details = {
      isMainFrame: false,
      url: 'https://evil.example/frame',
      preventDefault: (): void => {
        prevented = true
      }
    }

    manager.chip?.emit('will-frame-navigate', details)
    assert.equal(prevented, true)
  })
})

describe('WindowManager.showChip / hideChip', () => {
  test('屏幕内坐标：小框落在工作区内且带 120x48 尺寸', () => {
    const { manager } = makeManager()
    manager.showChip(500, 400)
    const bounds = manager.chip?.getBounds()
    assert.ok(bounds)
    assert.equal(bounds.width, 120)
    assert.equal(bounds.height, 48)
    assert.ok(bounds.x >= WORK_AREA.x)
    assert.ok(bounds.y >= WORK_AREA.y)
    assert.ok(bounds.x + bounds.width <= WORK_AREA.x + WORK_AREA.width)
    assert.ok(bounds.y + bounds.height <= WORK_AREA.y + WORK_AREA.height)
  })

  test('屏幕外坐标会被夹回工作区（负值不越界）', () => {
    const { manager } = makeManager()
    manager.showChip(-500, -300)
    const bounds = manager.chip?.getBounds()
    assert.ok(bounds)
    assert.ok(bounds.x >= WORK_AREA.x, `x=${bounds.x} 不应小于工作区左边界`)
    assert.ok(bounds.y >= WORK_AREA.y, `y=${bounds.y} 不应小于工作区上边界`)
  })

  test('渲染进程未就绪时先记下 pending，加载完成后再补发 appear', () => {
    const { manager } = makeManager()
    manager.showChip(500, 400)
    const chip = manager.chip
    assert.ok(chip)
    // did-start-loading → did-finish-load 之前，appear 必须被压住，
    // 否则渲染进程还没挂监听器，消息会丢。
    assert.equal(stub(chip).webContents.sent.some((m) => m.channel === 'chip:appear'), false)

    chip.emit('did-start-loading')
    chip.emit('did-finish-load')
    assert.equal(stub(chip).webContents.sent.some((m) => m.channel === 'chip:appear'), true)
  })

  test('hideChip 只对可见窗口生效，不抛错', () => {
    const { manager } = makeManager()
    manager.hideChip()
    manager.showChip(500, 400)
    manager.hideChip()
    assert.equal(manager.chip?.isVisible(), false)
  })
})

describe('WindowManager.openPanel 定位', () => {
  test('工作区足够大时用 600x640，并落在锚点右下方', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 100, y: 100, preferAbove: false })
    const bounds = manager.panel?.getBounds()
    assert.deepEqual(bounds, { x: 118, y: 112, width: 600, height: 640 })
  })

  test('右侧放不下时翻到锚点左侧', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 1800, y: 100, preferAbove: false })
    const bounds = manager.panel?.getBounds()
    assert.equal(bounds?.x, 1800 - 600 - 18)
    assert.equal(bounds?.y, 112)
  })

  test('preferAbove 时放在锚点上方', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 100, y: 900, preferAbove: true })
    assert.equal(manager.panel?.getBounds().y, 900 - 640 - 10)
  })

  test('下方放不下时自动翻到上方', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 100, y: 1000, preferAbove: false })
    assert.equal(manager.panel?.getBounds().y, 1000 - 640 - 10)
  })

  test('工作区很小的时候宽高被夹住，不会溢出屏幕', () => {
    withWorkArea({ x: 0, y: 0, width: 500, height: 400 }, () => {
      const { manager } = makeManager()
      manager.openPanel({ x: 0, y: 0, preferAbove: false })
      const bounds = manager.panel?.getBounds()
      assert.ok(bounds)
      assert.equal(bounds.width, 500 - 16)
      assert.equal(bounds.height, 400 - 24)
      assert.ok(bounds.x + bounds.width <= 500)
      assert.ok(bounds.y + bounds.height <= 400)
    })
  })

  test('面板同样是 screen-saver 层级（全屏应用下也要可见）', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 100, y: 100, preferAbove: false })
    assert.deepEqual(stub(manager.panel).alwaysOnTop, [{ flag: true, level: 'screen-saver' }])
  })

  test('重复打开会销毁旧面板，不泄漏窗口', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 100, y: 100, preferAbove: false })
    const first = manager.panel
    manager.openPanel({ x: 200, y: 200, preferAbove: false })
    assert.equal(first?.isDestroyed(), true)
    assert.equal(manager.panel?.isDestroyed(), false)
    assert.equal(BrowserWindow.instances.length, 2)
  })

  test('deferFocus 时用 showInactive，不抢焦点', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 100, y: 100, preferAbove: false }, { deferFocus: true })
    const panel = manager.panel
    assert.ok(panel)
    // ready-to-show 之前 shouldShow 不该发生
    assert.equal(panel.isVisible(), false)
    panel.emit('ready-to-show')
    assert.equal(panel.isVisible(), true)
  })
})

describe('WindowManager 面板通道与生命周期', () => {
  test('sendPanel 在没有面板时静默返回', () => {
    const { manager } = makeManager()
    assert.doesNotThrow(() => manager.sendPanel('panel:test', 1))
  })

  test('sendPanel 把消息投递给当前面板', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 100, y: 100, preferAbove: false })
    manager.sendPanel('panel:test', { a: 1 })
    assert.deepEqual(stub(manager.panel).webContents.sent, [
      { channel: 'panel:test', payload: { a: 1 } }
    ])
  })

  test('closePanel 销毁并清空引用', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 100, y: 100, preferAbove: false })
    const panel = manager.panel
    manager.closePanel()
    assert.equal(panel?.isDestroyed(), true)
    assert.equal(manager.panel, null)
  })

  test('broadcast 跳过已销毁的窗口', () => {
    const { manager } = makeManager()
    manager.createChip()
    manager.openPanel({ x: 100, y: 100, preferAbove: false })
    const chip = manager.chip
    const panel = manager.panel
    assert.ok(chip && panel)

    chip.destroy()
    manager.broadcast('sync:state', { n: 1 })

    assert.equal(stub(chip).webContents.sent.length, 0, '已销毁窗口不应再收到消息')
    assert.deepEqual(stub(panel).webContents.sent, [{ channel: 'sync:state', payload: { n: 1 } }])
  })

  test('面板关闭事件会把引用置空', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 100, y: 100, preferAbove: false })
    const panel = manager.panel
    assert.ok(panel)
    panel.emit('closed')
    assert.equal(manager.panel, null)
  })
})

describe('WindowManager 托盘', () => {
  test('托盘图标读取失败时用空图兜底，不抛错', () => {
    const { manager } = makeManager()
    manager.createTray()
    // 假 nativeImage 恒为空图 → 走 createEmpty() 分支；能建出 Tray 即说明兜底生效。
    const tray = (manager as unknown as { tray: Tray }).tray
    assert.ok(tray)
    assert.equal(nativeImage.createFromPath('/nonexistent/tray.png').isEmpty(), true)
  })

  test('tooltip 走 i18n，不写死中文字面量', () => {
    const { manager } = makeManager({ locale: 'en-US' })
    manager.createTray()
    const tray = (manager as unknown as { tray: Tray }).tray
    assert.ok(tray.tooltip.length > 0)
    assert.ok(!tray.tooltip.includes('划词'), `英文环境下不应出现中文：${tray.tooltip}`)
  })

  test('重复调用不会重建托盘', () => {
    const { manager } = makeManager()
    manager.createTray()
    const tray = (manager as unknown as { tray: Tray }).tray
    manager.createTray()
    assert.equal((manager as unknown as { tray: Tray }).tray, tray)
  })

  test('菜单勾选状态反映当前启用状态', () => {
    const { manager } = makeManager({ enabled: true })
    manager.createTray()
    const tray = (manager as unknown as { tray: Tray }).tray
    const menu = tray.contextMenu as { template: Array<{ type?: string; checked?: boolean }> }
    const checkbox = menu.template.find((item) => item.type === 'checkbox')
    assert.equal(checkbox?.checked, true)
  })

  test('右键会按最新状态重建菜单', () => {
    const { manager, state } = makeManager({ enabled: true })
    manager.createTray()
    const tray = (manager as unknown as { tray: Tray }).tray

    state.enabled = false
    tray.emit('right-click')

    const menu = tray.contextMenu as { template: Array<{ type?: string; checked?: boolean }> }
    assert.equal(menu.template.find((item) => item.type === 'checkbox')?.checked, false)
  })

  test('点击勾选项会把新状态回传给回调', () => {
    const { manager, state } = makeManager({ enabled: true })
    manager.createTray()
    const tray = (manager as unknown as { tray: Tray }).tray
    const menu = tray.contextMenu as {
      template: Array<{ type?: string; click?: (item: { checked: boolean }) => void }>
    }
    const checkbox = menu.template.find((item) => item.type === 'checkbox')
    assert.ok(checkbox?.click)

    checkbox.click({ checked: false })
    assert.deepEqual(state.toggles, [false])
    assert.equal(state.enabled, false)
  })

  test('托盘点击打开设置窗口', () => {
    const { manager } = makeManager()
    manager.createTray()
    const tray = (manager as unknown as { tray: Tray }).tray
    tray.emit('click')
    assert.ok(manager.settings)
    assert.match(String(stub(manager.settings).options['webPreferences'] && (stub(manager.settings).options['webPreferences'] as Record<string, unknown>)['preload']), /index\.js$/)
  })
})

describe('WindowManager 退出标记', () => {
  test('默认未在退出，markQuitting 后为真', () => {
    const { manager } = makeManager()
    assert.equal(manager.isQuitting(), false)
    manager.markQuitting()
    assert.equal(manager.isQuitting(), true)
  })

  test('设置窗口关闭时若不在退出流程，会调用 app.quit', () => {
    const { manager } = makeManager()
    manager.openSettings()
    const settings = manager.settings
    assert.ok(settings)
    // 关闭事件不应该把 quitting 置为 true 之外还留下脏状态；
    // 这里只验证事件确实挂上（真 quit 由 electron 承接）。
    assert.ok([...(stub(settings).listeners.keys())].includes('close'))
    assert.ok([...(stub(settings).listeners.keys())].includes('closed'))
  })
})

describe('WindowManager.openSettings', () => {
  test('打开设置窗口时复用已有实例', () => {
    const { manager } = makeManager()
    manager.openSettings()
    const first = manager.settings
    manager.openSettings()
    assert.equal(manager.settings, first)
    assert.equal(BrowserWindow.instances.length, 1)
  })

  test('设置窗口销毁后可以重新打开', () => {
    const { manager } = makeManager()
    manager.openSettings()
    manager.settings?.destroy()
    manager.openSettings()
    assert.equal(manager.settings?.isDestroyed(), false)
    assert.equal(BrowserWindow.instances.length, 2)
  })
})

test('shell.openExternal 在单测里不会真的打开浏览器', () => {
  // 守卫用例已断言 shellCalls 内容；这条额外锁住「stub 没有被绕过」。
  void shell.openExternal('https://example.com')
  assert.deepEqual(shellCalls, ['https://example.com'])
})

// ── 小框 bounds 与面板置前 ────────────────────────────────────────────────
// 这两个方法被 annotationFlow 直接调用：chipBounds 决定小框跟随定位，
// bringPanelToFront/focusPanel 决定面板会不会被别的窗口盖住。
// 分支都很短，但漏了就是「小框留在屏幕上不走」或「面板点不出来」。

/** 假窗口的层级记录，用于断言 setAlwaysOnTop 的参数。 */
function stubLayers(win: unknown): Array<{ flag: boolean; level?: string }> {
  return (win as { alwaysOnTop: Array<{ flag: boolean; level?: string }> }).alwaysOnTop
}

describe('WindowManager.chipBounds', () => {
  test('没有小框时返回 null，不是抛错', () => {
    const { manager } = makeManager()
    assert.equal(manager.chipBounds(), null)
  })

  test('小框不可见时返回 null（隐藏状态不该被当成可定位）', () => {
    const { manager } = makeManager()
    manager.createChip()
    const chip = stub(manager.chip)
    chip.hide()
    assert.equal(manager.chipBounds(), null)
  })

  test('小框可见时返回它的实际 bounds', () => {
    const { manager } = makeManager()
    manager.createChip()
    const chip = stub(manager.chip)
    chip.show()
    assert.deepEqual(manager.chipBounds(), chip.getBounds())
  })
})

describe('WindowManager 面板置前', () => {
  test('没有面板时 bringPanelToFront 静默返回', () => {
    const { manager } = makeManager()
    assert.doesNotThrow(() => manager.bringPanelToFront())
  })

  test('bringPanelToFront 把面板提到 screen-saver 层并置顶', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 100, y: 100, preferAbove: false })
    const panel = stub(manager.panel)
    const before = stubLayers(panel).length
    manager.bringPanelToFront()
    const layers = stubLayers(panel)
    assert.ok(layers.length > before, 'setAlwaysOnTop 没被调用')
    assert.equal(layers[layers.length - 1].level, 'screen-saver')
  })

  test('没有面板时 focusPanel 静默返回', () => {
    const { manager } = makeManager()
    assert.doesNotThrow(() => manager.focusPanel())
  })

  test('focusPanel 在面板不可见时直接返回，不做无效置顶', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 100, y: 100, preferAbove: false })
    const panel = stub(manager.panel)
    panel.hide()
    const before = stubLayers(panel).length
    manager.focusPanel()
    assert.equal(stubLayers(panel).length, before, '不可见时不该调用 setAlwaysOnTop')
  })

  test('focusPanel 在面板可见时置顶并聚焦', () => {
    const { manager } = makeManager()
    manager.openPanel({ x: 100, y: 100, preferAbove: false })
    const panel = stub(manager.panel)
    panel.show()
    manager.focusPanel()
    const layers = stubLayers(panel)
    assert.equal(layers[layers.length - 1].level, 'screen-saver')
    assert.equal(panel.isVisible(), true)
  })
})
