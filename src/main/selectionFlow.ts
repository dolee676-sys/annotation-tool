import { basename } from 'node:path'
import { chooseAnchorPoints, type Point } from './selectionGeometry.ts'
import type { RawSelection } from './selectionCore.ts'
import type { SettingsStore } from './settings.ts'
import type { WindowManager } from './windows.ts'
import { normalizeAppName } from '../shared/appNames.ts'

export interface SelectionFlowDeps {
  settings: SettingsStore
  windows: WindowManager
  broadcast: () => void
  screen: {
    getDisplayNearestPoint: (point: Point) => { workArea: { x: number; y: number; width: number; height: number } }
    getCursorScreenPoint: () => Point
  }
  toDip: (point: Point) => Point
  debug?: (data: Record<string, unknown>) => void
}

interface ActiveSelection {
  text: string
  programName: string
  anchor: Point
  contextPoint: Point
  preferAbove: boolean
}

let deps: SelectionFlowDeps | null = null
let activeSelection: ActiveSelection | null = null
let chipTimer: NodeJS.Timeout | null = null
let chipShowId = 0

export function initSelectionFlow(next: SelectionFlowDeps): void {
  deps = next
  activeSelection = null
  chipShowId = 0
}

export function getActiveSelection(): ActiveSelection | null {
  return activeSelection
}

export function currentChipShowId(): number {
  return chipShowId
}

export function hideChip(): void {
  if (chipTimer) {
    clearTimeout(chipTimer)
    chipTimer = null
  }
  deps?.windows.hideChip()
}

function appAllowed(programName: string): boolean {
  if (!deps) return false
  const s = deps.settings.get()
  if (s.filterMode === 'all') return true
  const target = normalizeAppName(programName)
  if (!target) return false
  return s.whitelist.some((entry) => {
    const item = normalizeAppName(entry)
    return item.length > 0 && item === target
  })
}

export function handleSelection(raw: RawSelection): void {
  if (!deps) return
  const s = deps.settings.get()
  if (!s.enabled) return

  const rawText = (raw.text || '').trim()
  if (!rawText) {
    hideChip()
    return
  }

  const programName = (raw.programName || '未知应用').trim() || '未知应用'
  if (normalizeAppName(programName) === normalizeAppName(basename(process.execPath))) return
  const before = deps.settings.get().detectedApps.length
  deps.settings.touchApp(programName)
  if (deps.settings.get().detectedApps.length !== before) deps.broadcast()

  if (!appAllowed(programName)) {
    hideChip()
    return
  }

  const text = rawText

  const { anchorSource, contextSource } = chooseAnchorPoints(raw)
  // 读上下文时用选区起点命中源应用，避免小框在屏幕边缘被夹住后盖住终点。
  const anchor = anchorSource ? deps.toDip(anchorSource) : deps.screen.getCursorScreenPoint()
  const contextPoint = contextSource ? deps.toDip(contextSource) : anchor

  const display = deps.screen.getDisplayNearestPoint(anchor)
  const preferAbove = anchor.y > display.workArea.y + display.workArea.height - 220

  activeSelection = { text, programName, anchor, contextPoint, preferAbove }
  chipShowId += 1
  deps.windows.showChip(anchor.x + 10, anchor.y + 8)
  deps.debug?.({
    phase: 'show',
    programName,
    posLevel: raw.posLevel,
    mouseEnd: raw.mousePosEnd,
    endBottom: raw.endBottom,
    anchor,
    workArea: display.workArea,
    chip: deps.windows.chipBounds()
  })

  if (chipTimer) clearTimeout(chipTimer)
  chipTimer = setTimeout(() => {
    hideChip()
  }, 15000)
}
