import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { powershellRuntime, type PowershellOp } from './powershellRuntime.ts'
import { buildLegacySelectionScript, buildLegacyTitleScript } from './powershellScripts.ts'

const run = promisify(execFile)

export interface SelectionContext {
  ok: boolean
  text?: string
  selected?: string
  error?: string
  method?: 'selection' | 'document-search'
  windowTitle?: string
}

/**
 * helper 调用实现（可注入替换，仅供测试）。
 * 生产场景固定走 powershellRuntime 单例；测试用 __setRuntimeCallerForTests 注入 fake。
 */
export type RuntimeCaller = (
  op: PowershellOp,
  args: Record<string, unknown>,
  timeoutMs: number
) => Promise<unknown>

let runtimeCaller: RuntimeCaller = (op, args, timeoutMs) =>
  powershellRuntime.request(op, args, timeoutMs)

/** 仅测试使用：替换 helper 调用实现，返回恢复函数。 */
export function __setRuntimeCallerForTests(caller: RuntimeCaller): () => void {
  const previous = runtimeCaller
  runtimeCaller = caller
  return () => {
    runtimeCaller = previous
  }
}

/**
 * 旧的一次性 execFile 路径（回退兜底）。
 * 脚本由 powershellScripts 的共享定义拼出（与常驻路径同源），参数语义未变；
 * 常驻 helper 任何异常都 catch 后走这里，保证行为不劣化。
 */
async function getForegroundWindowTitleLegacy(pointX: number, pointY: number): Promise<string> {
  const script = buildLegacyTitleScript(pointX, pointY)
  try {
    const { stdout } = await run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-Command', script],
      { timeout: 4000, windowsHide: true }
    )
    return stdout.trim()
  } catch {
    return ''
  }
}

/**
 * 划词上下文旧路径（回退兜底）。
 * 取词逻辑来自 powershellScripts 的共享 `Invoke-SelectionOp`；
 * 输出仍是 `ConvertTo-Json -Compress` 的单行 JSON，字段与失败出口不变。
 */
async function getSelectionContextLegacy(
  before: number,
  after: number,
  pointX: number,
  pointY: number,
  selectedB64: string
): Promise<SelectionContext> {
  const script = buildLegacySelectionScript({ pointX, pointY, before, after, selectedB64 })
  try {
    const { stdout } = await run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-Command', script],
      { timeout: 6000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
    )
    const line = stdout
      .trim()
      .split(/\r?\n/)
      .filter((item) => item.trim().startsWith('{'))
      .pop()
    if (!line) return { ok: false, error: '没有返回内容' }
    const parsed = JSON.parse(line) as SelectionContext
    return normalizeSelectionResult(parsed, before)
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

/** 与旧实现一致的结果后处理：超长截断 + 首尾空白清理。 */
function normalizeSelectionResult(parsed: SelectionContext, before: number): SelectionContext {
  if (parsed.ok && parsed.text) {
    const limit = before * 2 + 1200
    if (parsed.text.length > limit) parsed.text = parsed.text.slice(0, limit)
    parsed.text = parsed.text.trim()
  }
  return parsed
}

/** helper 返回值校验：不是预期形态就抛错，让外层回退旧路径。 */
function assertSelectionObject(data: unknown): SelectionContext {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('helper 返回了非对象结果')
  }
  return data as SelectionContext
}

export async function getForegroundWindowTitle(point?: { x: number; y: number }): Promise<string> {
  if (process.platform !== 'win32') return ''
  const pointX = point && Number.isFinite(point.x) ? Math.round(point.x) : -1
  const pointY = point && Number.isFinite(point.y) ? Math.round(point.y) : -1
  // 优先走常驻 helper（热态 <100ms）；任何异常（超时/冷却/respawn/未就绪）
  // 都回退旧的一次性 execFile 路径，返回值格式与旧实现完全一致。
  try {
    const data = await runtimeCaller('title', { pointX, pointY }, 4000)
    if (typeof data !== 'string') throw new Error('helper 返回了非字符串标题')
    return data.trim()
  } catch {
    return getForegroundWindowTitleLegacy(pointX, pointY)
  }
}

export async function getSelectionContext(
  chars = 300,
  selectedText = '',
  point?: { x: number; y: number }
): Promise<SelectionContext> {
  if (process.platform !== 'win32') return { ok: false, error: '仅支持 Windows' }
  const before = Math.min(1000, Math.max(1, Math.round(chars)))
  const after = before
  const pointX = point && Number.isFinite(point.x) ? Math.round(point.x) : -1
  const pointY = point && Number.isFinite(point.y) ? Math.round(point.y) : -1
  const selectedB64 = Buffer.from(selectedText.slice(0, 4000), 'utf8').toString('base64')
  // 优先走常驻 helper（Add-Type 只编译一次）；异常时回退旧路径，
  // 返回值格式（含 no-text-pattern-with-selection 等 JSON 约定）完全不变。
  try {
    const data = assertSelectionObject(
      await runtimeCaller('selection', { pointX, pointY, before, after, selectedB64 }, 6000)
    )
    return normalizeSelectionResult(data, before)
  } catch {
    return getSelectionContextLegacy(before, after, pointX, pointY, selectedB64)
  }
}
