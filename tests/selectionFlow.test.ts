import assert from 'node:assert/strict'
import test from 'node:test'
import {
  chooseAnchorPoints,
  isPointInside,
  isUsablePoint,
  placeChip,
  toDipPointWith
} from '../src/main/selectionGeometry.ts'
import {
  currentChipShowId,
  getActiveSelection,
  handleSelection,
  hideChip,
  initSelectionFlow
} from '../src/main/selectionFlow.ts'
import type { SettingsStore } from '../src/main/settings.ts'
import type { WindowManager } from '../src/main/windows.ts'

const workArea = { x: 0, y: 0, width: 1920, height: 1040 }

function setup(overrides: {
  enabled?: boolean
  filterMode?: 'all' | 'whitelist'
  whitelist?: string[]
  cursor?: { x: number; y: number }
} = {}) {
  let settingsValue = {
    enabled: overrides.enabled ?? true,
    filterMode: overrides.filterMode ?? ('all' as const),
    whitelist: overrides.whitelist ?? [],
    detectedApps: [] as Array<{ name: string }>
  }
  const settings = {
    get: () => settingsValue,
    touchApp: (name: string) => {
      if (!settingsValue.detectedApps.some((item) => item.name === name)) {
        settingsValue = {
          ...settingsValue,
          detectedApps: [...settingsValue.detectedApps, { name }]
        }
      }
    }
  } as unknown as SettingsStore
  const shown: Array<{ x: number; y: number }> = []
  let bounds: { x: number; y: number; width: number; height: number } | null = null
  const windows = {
    showChip: (x: number, y: number) => {
      shown.push({ x, y })
      bounds = { x, y, width: 120, height: 48 }
    },
    hideChip: () => {
      bounds = null
    },
    chipBounds: () => bounds
  } as unknown as WindowManager
  const debug: Record<string, unknown>[] = []
  let broadcasts = 0
  initSelectionFlow({
    settings,
    windows,
    broadcast: () => {
      broadcasts += 1
    },
    screen: {
      getDisplayNearestPoint: () => ({ workArea }),
      getCursorScreenPoint: () => overrides.cursor ?? { x: 10, y: 20 }
    },
    toDip: (point) => point,
    debug: (entry) => debug.push(entry)
  })
  return { shown, debug, getBounds: () => bounds, getBroadcasts: () => broadcasts }
}

test('坐标判断与 chip 边界计算', () => {
  assert.equal(isUsablePoint(null), false)
  assert.equal(isUsablePoint({ x: -99999, y: 1 }), false)
  assert.equal(isUsablePoint({ x: Number.NaN, y: 1 }), false)
  assert.equal(isUsablePoint({ x: 10, y: 20 }), true)

  const chosen = chooseAnchorPoints({
    mousePosEnd: { x: 300, y: 300 },
    startTop: { x: 100, y: 100 }
  })
  assert.deepEqual(chosen.anchorSource, { x: 300, y: 300 })
  assert.deepEqual(chosen.contextSource, { x: 100, y: 100 })
  assert.deepEqual(chooseAnchorPoints({ endBottom: { x: 5, y: 6 } }).anchorSource, { x: 5, y: 6 })
  assert.equal(chooseAnchorPoints({}).anchorSource, null)

  assert.equal(isPointInside({ x: 5, y: 5 }, { x: 10, y: 10, width: 20, height: 20 }, 8), true)
  assert.equal(isPointInside({ x: 40, y: 5 }, { x: 10, y: 10, width: 20, height: 20 }, 8), false)
  assert.deepEqual(placeChip(5000, -20, workArea, 120, 48), {
    x: 1796,
    y: 4,
    width: 120,
    height: 48
  })

  assert.deepEqual(toDipPointWith({ x: 10, y: 20 }, 'darwin'), { x: 10, y: 20 })
  assert.deepEqual(
    toDipPointWith({ x: 20, y: 40 }, 'win32', { screenToDipPoint: (p) => ({ x: p.x + 1, y: p.y + 2 }) }),
    { x: 21, y: 42 }
  )
  assert.deepEqual(
    toDipPointWith(
      { x: 20, y: 40 },
      'win32',
      {
        screenToDipPoint: () => {
          throw new Error('fallback')
        },
        scaleFactor: 2
      }
    ),
    { x: 10, y: 20 }
  )
  assert.deepEqual(toDipPointWith({ x: 30, y: 50 }, 'linux'), { x: 30, y: 50 })
})

test('关闭总开关、空选区、自身进程都直接隐藏', () => {
  const off = setup({ enabled: false })
  handleSelection({ text: '文字', programName: 'Chrome' })
  assert.equal(off.shown.length, 0)

  const on = setup()
  handleSelection({ text: '   ', programName: 'Chrome' })
  assert.equal(on.shown.length, 0)

  handleSelection({ text: '文字', programName: process.execPath.split(/[\\/]/).pop() })
  assert.equal(on.shown.length, 0)
})

test('白名单只允许命中的应用，并按屏幕坐标显示 chip', () => {
  const denied = setup({ filterMode: 'whitelist', whitelist: ['chrome.exe'] })
  handleSelection({ text: '文字', programName: 'notepad.exe' })
  assert.equal(denied.shown.length, 0)

  const allowed = setup({ filterMode: 'whitelist', whitelist: ['chrome.exe'] })
  handleSelection({
    text: '  需要注解  ',
    programName: 'Chrome',
    startTop: { x: 100, y: 100 },
    mousePosEnd: { x: 300, y: 200 },
    posLevel: 2
  })
  assert.deepEqual(allowed.shown, [{ x: 310, y: 208 }])
  assert.equal(allowed.getBroadcasts(), 1)
  assert.deepEqual(getActiveSelection(), {
    text: '需要注解',
    programName: 'Chrome',
    anchor: { x: 300, y: 200 },
    contextPoint: { x: 100, y: 100 },
    preferAbove: false
  })
  assert.equal(currentChipShowId(), 1)
  assert.equal(allowed.debug.at(-1)?.phase, 'show')
  hideChip()
})

test('没有有效坐标时用鼠标位置，底部区域优先显示在上方', () => {
  const { shown, getBounds } = setup({ cursor: { x: 44, y: 55 } })
  handleSelection({
    text: '文字',
    programName: 'Chrome',
    startTop: { x: -99999, y: -99999 },
    mousePosEnd: { x: -99999, y: -99999 }
  })
  assert.deepEqual(shown, [{ x: 54, y: 63 }])
  assert.equal(getActiveSelection()?.preferAbove, false)
  assert.ok(getBounds())

  const nearBottom = setup()
  handleSelection({
    text: '文字',
    programName: 'Chrome',
    mousePosEnd: { x: 300, y: 1000 }
  })
  assert.equal(getActiveSelection()?.preferAbove, true)
  nearBottom.shown.length = 0
  hideChip()
})
