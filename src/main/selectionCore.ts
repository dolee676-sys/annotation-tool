import { logError } from './logger.ts'

const SELECTION_TIMEOUT_MS = 5000
const RECOVERY_COOLDOWN_MS = 15000
/** 连续多少次「有拖动但读不到选区」才判定取词服务卡死。 */
const MISS_LIMIT = 3

export interface Point {
  x: number
  y: number
}

export interface MousePoint {
  x: number
  y: number
}

export interface RawSelection {
  text: string
  programName?: string
  startTop?: Point
  startBottom?: Point
  endTop?: Point
  endBottom?: Point
  mousePosStart?: Point
  mousePosEnd?: Point
  method?: number
  posLevel?: number
  isFullscreen?: boolean
}

export type HookStatus = 'starting' | 'running' | 'stopped' | 'error'

type SelectionHookCtor = new () => SelectionHookInstance

export interface SelectionHookInstance {
  on(event: 'text-selection', cb: (data: RawSelection) => void): void
  on(event: 'mouse-down', cb: (data: MousePoint & { button?: number }) => void): void
  on(event: 'mouse-up', cb: (data: MousePoint & { button?: number }) => void): void
  on(event: 'mouse-wheel', cb: (data: MousePoint & { flag?: number }) => void): void
  on(event: 'key-down', cb: (data: { uniKey?: string; vkCode?: number }) => void): void
  on(event: 'status', cb: (status: string) => void): void
  on(event: 'error', cb: (err: Error) => void): void
  start(config?: Record<string, unknown>): boolean
  stop(): void
  cleanup(): void
  getCurrentSelection(): RawSelection | null
  isRunning?(): boolean
  isAccessibilityTrusted?(): boolean
}

export type SelectionHookFactory = () => SelectionHookInstance

export interface SelectionHandlers {
  onSelection: (data: RawSelection) => void
  onMouseDown: (point: MousePoint) => void
  onWheel: () => void
  onEscape: () => void
  onStatus: (status: HookStatus, error?: string) => void
}

function defaultFactory(): SelectionHookInstance {
  // selection-hook is a native N-API CommonJS module; keep the require so
  // electron-vite does not try to bundle the prebuilt binary.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const SelectionHook = require('selection-hook') as SelectionHookCtor
  return new SelectionHook()
}

export class SelectionService {
  private hook: SelectionHookInstance | null = null
  private readonly handlers: SelectionHandlers
  private readonly factory: SelectionHookFactory
  private mouseDown: { point: MousePoint; at: number } | null = null
  private lastClick: { point: MousePoint; at: number } | null = null
  private selectionTimer: NodeJS.Timeout | null = null
  private recoveryTimer: NodeJS.Timeout | null = null
  private lastRecoveryAt = 0
  private idleMisses = 0
  status: HookStatus = 'stopped'
  error?: string

  constructor(handlers: SelectionHandlers, factory: SelectionHookFactory = defaultFactory) {
    this.handlers = handlers
    this.factory = factory
  }

  start(): boolean {
    if (this.hook) return this.isRunning()
    this.clearSelectionTimer()
    this.clearRecoveryTimer()
    this.mouseDown = null
    this.lastClick = null
    this.idleMisses = 0
    this.error = undefined
    let hook: SelectionHookInstance | null = null
    let startFailure: string | null = null

    const dispose = (): void => {
      if (!hook) return
      try {
        hook.stop()
        hook.cleanup()
      } catch {
        /* native cleanup best effort */
      }
      hook = null
    }

    try {
      hook = this.factory()
      hook.on('text-selection', (data) => {
        this.clearSelectionTimer()
        this.idleMisses = 0
        this.handlers.onSelection(data)
      })
      hook.on('mouse-down', (data) => {
        this.mouseDown = { point: { x: data.x, y: data.y }, at: Date.now() }
        this.handlers.onMouseDown({ x: data.x, y: data.y })
      })
      hook.on('mouse-up', (data) => {
        this.handleMouseUp({ x: data.x, y: data.y }, data.button)
      })
      hook.on('mouse-wheel', () => this.handlers.onWheel())
      hook.on('key-down', (data) => {
        if (data.uniKey === 'Escape') this.handlers.onEscape()
      })
      hook.on('status', (status) => {
        if (status === 'started') {
          if (!startFailure) this.setStatus('running')
        } else if (status === 'stopped') {
          if (this.hook === hook) this.hook = null
          this.setStatus('stopped')
        }
      })
      hook.on('error', (err) => {
        const starting = this.hook !== hook
        startFailure = err.message
        this.error = err.message
        this.setStatus('error', err.message)
        if (!starting && this.hook === hook) this.scheduleRecovery(3000)
      })

      const started = hook.start({ enableClipboard: true, debug: false })
      if (!started) {
        throw new Error(this.error ?? '取词服务启动失败（selection-hook 返回 false）')
      }
      if (startFailure) {
        dispose()
        this.hook = null
        this.error = startFailure
        this.setStatus('error', startFailure)
        return false
      }

      this.hook = hook
      if (this.status !== 'error') this.setStatus('running')
      return true
    } catch (error) {
      dispose()
      this.hook = null
      if (!this.error) {
        this.error = error instanceof Error ? error.message : String(error)
      }
      this.setStatus('error', this.error)
      return false
    }
  }

  private handleMouseUp(point: MousePoint, button = 0): void {
    const down = this.mouseDown
    this.mouseDown = null
    if (button !== 0 || !down) return
    const at = Date.now()
    const moved = Math.hypot(point.x - down.point.x, point.y - down.point.y) >= 6
    const previous = this.lastClick
    const doubleClick = Boolean(
      previous &&
        at - previous.at <= 500 &&
        Math.hypot(point.x - previous.point.x, point.y - previous.point.y) <= 4
    )
    this.lastClick = { point, at }
    if (!moved && !doubleClick) return
    this.clearSelectionTimer()
    this.selectionTimer = setTimeout(() => {
      this.selectionTimer = null
      if (this.status !== 'running') return
      // 事件丢了但底层仍能读到选区：直接补发，不重启服务。
      const rescued = this.readCurrentSelection()
      if (rescued) {
        this.idleMisses = 0
        this.handlers.onSelection(rescued)
        return
      }
      // 拖窗口、拖滚动条、拖拽后取消都会走到这里；单次读不到不等于卡死。
      this.idleMisses += 1
      if (this.idleMisses < MISS_LIMIT) return
      this.idleMisses = 0
      if (this.lastRecoveryAt > 0 && Date.now() - this.lastRecoveryAt < RECOVERY_COOLDOWN_MS) return
      this.lastRecoveryAt = Date.now()
      logError('selection:timeout', new Error('连续多次读不到选区，正在静默重启取词服务'))
      this.restart()
    }, SELECTION_TIMEOUT_MS)
    this.selectionTimer.unref()
  }

  private scheduleRecovery(delayMs: number): void {
    this.clearRecoveryTimer()
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = null
      if (this.status !== 'error' || (this.lastRecoveryAt > 0 && Date.now() - this.lastRecoveryAt < RECOVERY_COOLDOWN_MS)) return
      this.lastRecoveryAt = Date.now()
      logError('selection:recover', new Error(this.error ?? '取词服务异常，正在静默重启'))
      this.restart()
    }, delayMs)
    this.recoveryTimer.unref()
  }

  private clearSelectionTimer(): void {
    if (!this.selectionTimer) return
    clearTimeout(this.selectionTimer)
    this.selectionTimer = null
  }

  private clearRecoveryTimer(): void {
    if (!this.recoveryTimer) return
    clearTimeout(this.recoveryTimer)
    this.recoveryTimer = null
  }

  /** 抢救一次底层选区：有真实文本才算数，用于区分「事件丢失」和「服务卡死」。 */
  private readCurrentSelection(): RawSelection | null {
    try {
      const data = this.hook?.getCurrentSelection()
      if (!data || typeof data.text !== 'string') return null
      return data.text.trim() ? data : null
    } catch {
      return null
    }
  }

  private setStatus(status: HookStatus, error?: string): void {
    this.status = status
    if (error) this.error = error
    this.handlers.onStatus(status, error)
  }

  stop(): void {
    this.clearSelectionTimer()
    this.clearRecoveryTimer()
    this.mouseDown = null
    this.lastClick = null
    const hook = this.hook
    this.hook = null
    if (hook) {
      try {
        hook.stop()
        hook.cleanup()
      } catch {
        /* native cleanup best effort */
      }
    }
    this.setStatus('stopped')
  }

  restart(): boolean {
    this.stop()
    return this.start()
  }

  isRunning(): boolean {
    return this.status === 'running'
  }
}
