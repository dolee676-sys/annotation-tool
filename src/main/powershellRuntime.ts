/**
 * PowerShell 常驻运行时（单例）。
 *
 * 背景：src/main/context.ts 原实现每次调用都 execFile 一个新 powershell.exe，
 * 脚本内 Add-Type 现场编译 C# P/Invoke 并加载 UIAutomation 程序集，
 * 实测单次 550~780ms。本模块改为常驻单个 powershell.exe 子进程：
 *   - 惰性 spawn：首次 request 才启动，不给应用启动加压；
 *   - Add-Type 只在启动时编译一次，之后按请求调用已定义的函数；
 *   - stdin/stdout 单行 JSON 协议，按 id 匹配 Promise；
 *   - 空闲 5 分钟优雅退出（Node 侧关闭 stdin + kill）；
 *   - 单请求超时沿用调用方的 6s/4s 语义，超时 kill 子进程并指数退避重启；
 *   - 每分钟重启超过 3 次进入 60s 冷却，冷却期间 request 直接抛错，
 *     由调用方（context.ts）回退旧的一次性 execFile 路径；
 *   - PowerShell 侧在 init 时记录父 PID，每次响应后检查父进程是否存活，
 *     死了自杀，防止孤儿进程；Node 进程退出时也会 kill（process.on('exit')）。
 *
 * 并发策略（设计取舍）：主进程侧不排队不重试——热态调用 <100ms，无需并发队列；
 * 子进程 respawn 期间或冷却期间的新请求直接抛错，调用方立即降级走旧路径，
 * 保证「常驻失败绝不劣化现状」。
 */
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { logError } from './logger.ts'

/** 支持的操作类型（init 由运行时内部使用，不对调用方暴露）。 */
export type PowershellOp = 'ping' | 'title' | 'selection' | 'proctree'

/** 进程父子表的一行，字段名与 PowerShell 输出保持一致。 */
export interface ProcessTreeEntry {
  ProcessId: number
  ParentProcessId: number
}

/** 请求 payload：单行 JSON 写入子进程 stdin。 */
interface RuntimeRequest {
  id: string
  op: string
  args: Record<string, unknown>
}

/** 子进程响应：{id, ok, data|error}。 */
interface RuntimeResponse {
  id: string
  ok?: boolean
  data?: unknown
  error?: string
}

interface PendingEntry {
  op: string
  resolve: (data: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

interface ReadyWaiter {
  resolve: () => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

export interface PowershellRuntimeOptions {
  /** 测试注入：替代真实的 node:child_process.spawn。 */
  spawnFn?: typeof spawn
  /** 空闲多少毫秒后优雅退出，默认 5 分钟。 */
  idleExitMs?: number
  /** 等待子进程 ready 线的最长时间，默认 10s。 */
  readinessTimeoutMs?: number
  /** 重启冷却时长，默认 60s。 */
  cooldownMs?: number
  /** 每分钟滚动窗口内允许的最大重启次数，默认 3。 */
  maxRestartsPerMinute?: number
  /** 指数退避基础延迟，默认 500ms。 */
  respawnBaseMs?: number
  /** 指数退避最大延迟，默认 8s。 */
  respawnMaxMs?: number
  /** 传给子进程的父 PID 心跳目标，默认当前进程 PID。 */
  parentPid?: number
}

/** 启动就绪标记：子进程完成 Add-Type 编译后输出的首行。 */
const READY_ID = '__ready__'

const LOG_SCOPE = 'powershell-runtime'

/** 默认空闲退出：5 分钟。 */
const DEFAULT_IDLE_EXIT_MS = 5 * 60_000
const DEFAULT_READINESS_TIMEOUT_MS = 10_000
const DEFAULT_COOLDOWN_MS = 60_000
const DEFAULT_MAX_RESTARTS_PER_MINUTE = 3
const DEFAULT_RESPAWN_BASE_MS = 500
const DEFAULT_RESPAWN_MAX_MS = 8_000

const PS_FLAGS = ['-NoProfile', '-NonInteractive', '-STA', '-Command'] as const

/**
 * 常驻子进程引导脚本。
 * 结构：编码设置 → Add-Type（仅此一次）→ 函数定义 → ready 行 → 请求循环。
 * title/selection 两段逻辑与 context.ts 旧的一次性脚本逐字等价，
 * 区别仅在于把内联变量换成函数参数（值由请求 args 传入，语义不变）。
 */
const BOOTSTRAP_SCRIPT = `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$sigTitle = @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class ZhujieTitle {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hwnd, StringBuilder buf, int max);
}
"@
try { Add-Type -TypeDefinition $sigTitle -ErrorAction SilentlyContinue } catch { }
$sigForeground = @"
using System;
using System.Runtime.InteropServices;
public class ZhujieForeground {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
}
"@
try { Add-Type -TypeDefinition $sigForeground -ErrorAction SilentlyContinue } catch { }

function TitleOf($hwnd) {
  if ($hwnd -eq [IntPtr]::Zero) { return '' }
  $sb = New-Object System.Text.StringBuilder 512
  [void][ZhujieTitle]::GetWindowTextW($hwnd, $sb, 512)
  return $sb.ToString()
}

function Invoke-TitleOp {
  param([int]$pointX, [int]$pointY)
  # 用 Win32 GetWindowText 而非 UIA：IDEA 等应用不暴露 UIA 文本但窗口标题仍在。
  $title = ''
  if ($pointX -ge 0 -and $pointY -ge 0) {
    try {
      $pt = New-Object 'ZhujieTitle+POINT'
      $pt.X = $pointX
      $pt.Y = $pointY
      $h = [ZhujieTitle]::WindowFromPoint($pt)
      if ($h -ne [IntPtr]::Zero) { $title = TitleOf ([ZhujieTitle]::GetAncestor($h, 2)) }
    } catch { }
  }
  if (-not $title) { $title = TitleOf ([ZhujieTitle]::GetForegroundWindow()) }
  return $title
}

function Add-Candidate($list, $element) {
  if ($null -eq $element) { return }
  foreach ($existing in $list) {
    try { if ($existing.Equals($element)) { return } } catch { }
  }
  [void]$list.Add($element)
}

function Invoke-SelectionOp {
  param([int]$pointX, [int]$pointY, [int]$before, [int]$after, [string]$selectedB64)
  $selectedText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($selectedB64))
  try {
    $windowTitle = ''
    $hwnd = [ZhujieForeground]::GetForegroundWindow()
    $root = $null
    try { $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd) } catch { }
    if ($null -ne $root) { $windowTitle = $root.Current.Name }
    $focused = [System.Windows.Automation.AutomationElement]::FocusedElement

    $candidates = New-Object System.Collections.ArrayList
    $docCondition = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Document
    )

    # 面板/设置窗口可能已经抢到前台，不能只信 GetForegroundWindow。
    # 用划词位置命中的窗口作为第一优先级的取词来源。
    if ($pointX -ge 0 -and $pointY -ge 0) {
      try {
        $pt = New-Object 'ZhujieForeground+POINT'
        $pt.X = $pointX
        $pt.Y = $pointY
        $pointHwnd = [ZhujieForeground]::WindowFromPoint($pt)
        if ($pointHwnd -ne [IntPtr]::Zero) {
          $pointRoot = [ZhujieForeground]::GetAncestor($pointHwnd, 2)
          if ($pointRoot -ne [IntPtr]::Zero) {
            $pointRootElement = [System.Windows.Automation.AutomationElement]::FromHandle($pointRoot)
            Add-Candidate $candidates $pointRootElement
            if ($null -ne $pointRootElement) {
              foreach ($doc in $pointRootElement.FindAll([System.Windows.Automation.TreeScope]::Descendants, $docCondition)) {
                Add-Candidate $candidates $doc
              }
            }
          }
          Add-Candidate $candidates ([System.Windows.Automation.AutomationElement]::FromHandle($pointHwnd))
        }
      } catch { }
    }

    Add-Candidate $candidates $focused
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $parent = $focused
    for ($i = 0; $i -lt 8; $i++) {
      $parent = $walker.GetParent($parent)
      if ($null -eq $parent) { break }
      Add-Candidate $candidates $parent
    }
    Add-Candidate $candidates $root

    if ($null -ne $root) {
      foreach ($doc in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $docCondition)) {
        Add-Candidate $candidates $doc
      }
    }
    if ($null -ne $focused) {
      foreach ($doc in $focused.FindAll([System.Windows.Automation.TreeScope]::Descendants, $docCondition)) {
        Add-Candidate $candidates $doc
      }
    }

    $selected = ''
    $text = ''
    $method = ''

    foreach ($element in $candidates) {
      try {
        $pattern = $element.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
        if ($null -eq $pattern) { continue }
        $selection = $pattern.GetSelection()
        if ($null -eq $selection -or $selection.Count -eq 0) { continue }
        $selectedRange = $selection[0]
        $selected = $selectedRange.GetText(-1)
        if ([string]::IsNullOrWhiteSpace($selected)) { continue }
        $range = $selectedRange.Clone()
        [void]$range.MoveEndpointByUnit(0, 0, -$before)
        [void]$range.MoveEndpointByUnit(1, 0, $after)
        $text = $range.GetText(-1)
        $method = 'selection'
        break
      } catch { }
    }

    # TextPattern 有时返回旧选区，和这次划词不一致；只有匹配时才采用。
    $selectionMatches = $false
    if (-not [string]::IsNullOrWhiteSpace($selected) -and -not [string]::IsNullOrWhiteSpace($selectedText)) {
      $a = $selected -replace '\\s+', ''
      $b = $selectedText -replace '\\s+', ''
      $selectionMatches = $a.Contains($b) -or $b.Contains($a)
    }
    $needFallback = [string]::IsNullOrWhiteSpace($text)
    if (-not $needFallback -and -not [string]::IsNullOrWhiteSpace($selectedText) -and -not $selectionMatches) {
      $text = ''
      $needFallback = $true
    }

    # OneNote 等应用经常拿不到 TextPattern 的当前选区：退化为在文档全文里
    # 按选中文字定位，再截取前后文。
    if ($needFallback -and -not [string]::IsNullOrWhiteSpace($selectedText)) {
      $needle = $selectedText.Trim()
      foreach ($element in $candidates) {
        try {
          $pattern = $element.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
          if ($null -eq $pattern) { continue }
          $docRange = $pattern.DocumentRange
          if ($null -eq $docRange) { continue }
          $docText = $docRange.GetText(200000)
          if ([string]::IsNullOrWhiteSpace($docText)) { continue }

          $probe = if ($needle.Length -gt 120) { $needle.Substring(0, 120) } else { $needle }
          $index = $docText.IndexOf($probe, [System.StringComparison]::Ordinal)
          $matchLength = $probe.Length
          if ($index -lt 0 -and $needle.Length -gt 40) {
            $probe = $needle.Substring(0, 40)
            $index = $docText.IndexOf($probe, [System.StringComparison]::Ordinal)
            $matchLength = $probe.Length
          }
          if ($index -lt 0) {
            $norm = New-Object System.Text.StringBuilder
            $map = New-Object System.Collections.Generic.List[int]
            for ($i = 0; $i -lt $docText.Length; $i++) {
              $ch = $docText[$i]
              if (-not [char]::IsWhiteSpace($ch)) {
                [void]$norm.Append($ch)
                $map.Add($i)
              }
            }
            $normNeedle = ($needle -replace '\\s+', '')
            if ($normNeedle.Length -gt 120) { $normNeedle = $normNeedle.Substring(0, 120) }
            $normIndex = $norm.ToString().IndexOf($normNeedle, [System.StringComparison]::Ordinal)
            if ($normIndex -ge 0 -and $map.Count -gt $normIndex) {
              $index = $map[$normIndex]
              $endPos = $map[[Math]::Min($map.Count - 1, $normIndex + $normNeedle.Length - 1)]
              $matchLength = $endPos - $index + 1
            }
          }

          if ($index -ge 0) {
            $start = [Math]::Max(0, $index - $before)
            $end = [Math]::Min($docText.Length, $index + $matchLength + $after)
            $text = $docText.Substring($start, $end - $start)
            $selected = $selectedText
            $method = 'document-search'
            break
          }
        } catch { }
      }
    }

    if ([string]::IsNullOrWhiteSpace($text)) { throw 'no-text-pattern-with-selection' }
    return @{ ok = $true; text = $text; selected = $selected; method = $method; windowTitle = $windowTitle }
  } catch {
    return @{ ok = $false; error = $_.Exception.Message; windowTitle = $windowTitle }
  }
}

$script:parentProc = $null
function Write-ResponseLine([string]$json) { [Console]::Out.WriteLine($json) }

Write-ResponseLine '{"id":"__ready__","ok":true,"data":"ready"}'

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $id = ''
  $op = ''
  try {
    $req = $line | ConvertFrom-Json
    $id = [string]$req.id
    $op = [string]$req.op
  } catch { continue }
  $ok = $true
  $data = $null
  $errorText = ''
  try {
    switch ($op) {
      'init' {
        try { $script:parentProc = Get-Process -Id ([int]$req.args.parentPid) -ErrorAction Stop } catch { $script:parentProc = $null }
        $data = 'ready'
      }
      'ping' { $data = 'pong' }
      'title' { $data = Invoke-TitleOp ([int]$req.args.pointX) ([int]$req.args.pointY) }
      'selection' {
        $data = Invoke-SelectionOp ([int]$req.args.pointX) ([int]$req.args.pointY) ([int]$req.args.before) ([int]$req.args.after) ([string]$req.args.selectedB64)
      }
      'proctree' {
        # 只取两列，进程多时能显著减小序列化体积。
        $data = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId | ForEach-Object { @{ ProcessId = [int]$_.ProcessId; ParentProcessId = [int]$_.ParentProcessId } })
      }
      default { $ok = $false; $errorText = 'unknown-op' }
    }
  } catch {
    $ok = $false
    $errorText = $_.Exception.Message
  }
  if ($ok) {
    Write-ResponseLine (@{ id = $id; ok = $true; data = $data } | ConvertTo-Json -Compress -Depth 6)
  } else {
    Write-ResponseLine (@{ id = $id; ok = $false; error = $errorText } | ConvertTo-Json -Compress -Depth 6)
  }
  # 父进程 PID 心跳：父进程死了就自杀，防孤儿。
  if ($null -ne $script:parentProc) {
    try { if ($script:parentProc.HasExited) { break } } catch { }
  }
}
exit 0
`

/**
 * 常驻 PowerShell 运行时。生产代码使用导出的单例 powershellRuntime；
 * 测试用 new PowershellRuntime(options) 构造独立实例并注入 spawnFn。
 */
export class PowershellRuntime {
  private readonly options: Required<
    Pick<
      PowershellRuntimeOptions,
      | 'idleExitMs'
      | 'readinessTimeoutMs'
      | 'cooldownMs'
      | 'maxRestartsPerMinute'
      | 'respawnBaseMs'
      | 'respawnMaxMs'
      | 'parentPid'
    >
  >
  private readonly spawnFn: typeof spawn

  private child: ChildProcess | null = null
  private ready = false
  private disposed = false
  /** 主进程正在退出（process 'exit' 钩子触发）：本次关闭不算异常退出，不记错误不重启。 */
  private shuttingDown = false
  /** 本次关闭是空闲主动退出（不触发退避重启）。 */
  private idleClosing = false
  private pending = new Map<string, PendingEntry>()
  private readyWaiters: ReadyWaiter[] = []
  private stdoutBuffer = ''
  private stderrBuffer = ''
  private nextId = 0
  private idleTimer: NodeJS.Timeout | null = null
  private respawnTimer: NodeJS.Timeout | null = null
  private cooldownTimer: NodeJS.Timeout | null = null
  private inCooldown = false
  private restartTimes: number[] = []
  private respawnCount = 0
  private exitHook: (() => void) | null = null

  constructor(options: PowershellRuntimeOptions = {}) {
    this.options = {
      idleExitMs: options.idleExitMs ?? DEFAULT_IDLE_EXIT_MS,
      readinessTimeoutMs: options.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS,
      cooldownMs: options.cooldownMs ?? DEFAULT_COOLDOWN_MS,
      maxRestartsPerMinute: options.maxRestartsPerMinute ?? DEFAULT_MAX_RESTARTS_PER_MINUTE,
      respawnBaseMs: options.respawnBaseMs ?? DEFAULT_RESPAWN_BASE_MS,
      respawnMaxMs: options.respawnMaxMs ?? DEFAULT_RESPAWN_MAX_MS,
      parentPid: options.parentPid ?? process.pid
    }
    this.spawnFn = options.spawnFn ?? spawn
  }

  /**
   * 发起一次请求并等待响应。失败（超时/子进程退出/冷却中/respawn 中）一律抛错，
   * 由调用方 catch 后降级走旧的一次性 execFile 路径。
   */
  async request<T = unknown>(
    op: PowershellOp,
    args: Record<string, unknown> = {},
    timeoutMs: number
  ): Promise<T> {
    if (this.disposed) throw new Error('powershell-runtime-disposed')
    if (this.inCooldown) throw new Error('powershell-runtime-cooldown')
    if (this.respawnTimer !== null) throw new Error('powershell-runtime-respawning')
    if (!this.child) {
      this.spawnChild()
      if (!this.child) throw new Error('powershell-runtime-spawn-failed')
    }
    await this.waitReady(timeoutMs)
    const id = String(++this.nextId)
    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        logError(LOG_SCOPE, new Error(`request timeout: op=${op} timeout=${timeoutMs}ms`))
        reject(new Error('powershell-runtime-request-timeout'))
        // 超时说明子进程卡死，kill 后由 close 事件触发退避重启。
        this.killChild('request-timeout')
      }, timeoutMs)
      // 注意：这里不能 unref——请求未决时它是唯一的事件循环锚点，
      // unref 会让空转的循环直接退出、Promise 永不落定。
      this.pending.set(id, { op, resolve: resolve as (data: unknown) => void, reject, timer })
      this.writeRequest({ id, op, args })
      this.resetIdleTimer()
    })
  }

  /** 当前是否可用（未冷却、未销毁）。主要用于测试与诊断。 */
  get available(): boolean {
    return !this.disposed && !this.inCooldown
  }

  /**
   * 取系统进程父子表，供「取消编译」这类需要整树终止的场景使用。
   * 冷启动仍要等 PowerShell 起来（约 700ms），但热态（刚划过词）通常几十毫秒内返回；
   * 调用方负责在失败或超时时退回 taskkill /T。
   */
  async queryProcessTree(timeoutMs = 2000): Promise<ProcessTreeEntry[]> {
    const data = await this.request<ProcessTreeEntry[]>('proctree', {}, timeoutMs)
    return Array.isArray(data) ? data : []
  }

  /** 释放运行时：清空定时器、kill 子进程、移除进程退出钩子。 */
  dispose(): void {
    this.disposed = true
    this.clearTimers()
    this.failReadyWaiters(new Error('powershell-runtime-disposed'))
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error('powershell-runtime-disposed'))
      this.pending.delete(id)
    }
    this.killChild('dispose')
    if (this.exitHook) {
      process.removeListener('exit', this.exitHook)
      this.exitHook = null
    }
  }

  // ── 内部实现 ──────────────────────────────────────────────────────────

  /** 惰性 spawn 子进程并挂接事件；注册 process.on('exit') 清理钩子。 */
  private spawnChild(): void {
    if (this.disposed || this.child) return
    let child: ChildProcess
    try {
      child = this.spawnFn('powershell.exe', [...PS_FLAGS, BOOTSTRAP_SCRIPT], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      })
    } catch (error) {
      logError(LOG_SCOPE, error)
      this.registerRestart()
      return
    }
    this.child = child
    this.ready = false
    this.stdoutBuffer = ''
    this.stderrBuffer = ''
    if (!this.exitHook) {
      this.exitHook = () => {
        this.shuttingDown = true
        try {
          this.child?.kill()
        } catch {
          /* 进程退出钩子里尽力而为 */
        }
      }
      process.on('exit', this.exitHook)
    }
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => this.handleStdout(chunk))
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      // 只截断保留最近 2000 字符用于诊断，不解析不转发。
      this.stderrBuffer = (this.stderrBuffer + chunk).slice(-2000)
    })
    child.on('error', (error: Error) => this.handleChildError(error))
    child.on('close', (code: number | null, signal: string | null) =>
      this.handleChildClose(code, signal)
    )
    // init 请求：注入父 PID 心跳目标（Add-Type 已在引导脚本里完成编译）。
    this.writeRequest({ id: 'init', op: 'init', args: { parentPid: this.options.parentPid } })
    this.resetIdleTimer()
  }

  /** 写入单行 JSON 请求；写失败时立即拒绝当前请求，close 事件兜底处理。 */
  private writeRequest(request: RuntimeRequest): void {
    const stdin = this.child?.stdin
    if (!stdin || stdin.destroyed) {
      this.rejectPendingById(request.id, new Error('powershell-runtime-stdin-closed'))
      return
    }
    try {
      const ok = stdin.write(`${JSON.stringify(request)}\n`, (error) => {
        if (error) this.rejectPendingById(request.id, new Error('powershell-runtime-write-failed'))
      })
      if (!ok) {
        // 背压：等待 drain 即可，Node 会缓冲写入，无需特殊处理。
      }
    } catch (error) {
      this.rejectPendingById(
        request.id,
        error instanceof Error ? error : new Error('powershell-runtime-write-failed')
      )
    }
  }

  /** 等待子进程就绪；预算用尽或子进程启动失败则抛错（调用方降级）。 */
  private async waitReady(timeoutMs: number): Promise<void> {
    if (this.ready) return
    await new Promise<void>((resolve, reject) => {
      const budget = Math.max(1, Math.min(timeoutMs, this.options.readinessTimeoutMs))
      const timer = setTimeout(() => {
        this.removeReadyWaiter(waiter)
        reject(new Error('powershell-runtime-not-ready'))
        // 就绪预算用尽说明子进程启动异常，kill 后由 close 事件触发退避重启。
        this.killChild('ready-timeout')
      }, budget)
      // 同 request：不能 unref，等待就绪期间它锚定事件循环。
      const waiter: ReadyWaiter = { resolve, reject, timer }
      this.readyWaiters.push(waiter)
    })
  }

  private removeReadyWaiter(waiter: ReadyWaiter): void {
    clearTimeout(waiter.timer)
    const index = this.readyWaiters.indexOf(waiter)
    if (index >= 0) this.readyWaiters.splice(index, 1)
  }

  private resolveReadyWaiters(): void {
    const waiters = this.readyWaiters
    this.readyWaiters = []
    for (const waiter of waiters) {
      clearTimeout(waiter.timer)
      waiter.resolve()
    }
  }

  private failReadyWaiters(error: Error): void {
    const waiters = this.readyWaiters
    this.readyWaiters = []
    for (const waiter of waiters) {
      clearTimeout(waiter.timer)
      waiter.reject(error)
    }
  }

  /** stdout 按行缓冲与分发：JSON 响应按 id 匹配，其余行丢弃并记日志。 */
  private handleStdout(chunk: string): void {
    this.stdoutBuffer += chunk
    let newlineIndex = this.stdoutBuffer.indexOf('\n')
    while (newlineIndex >= 0) {
      const line = this.stdoutBuffer.slice(0, newlineIndex).replace(/\r$/, '').trim()
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1)
      if (line.length > 0) this.handleLine(line)
      newlineIndex = this.stdoutBuffer.indexOf('\n')
    }
  }

  private handleLine(line: string): void {
    let response: RuntimeResponse
    try {
      const parsed: unknown = JSON.parse(line)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
      response = parsed as RuntimeResponse
    } catch {
      logError(LOG_SCOPE, new Error(`dropped non-JSON stdout line: ${line.slice(0, 200)}`))
      return
    }
    const id = String(response.id ?? '')
    if (id === READY_ID) {
      if (response.ok) {
        this.ready = true
        this.resolveReadyWaiters()
        this.resetIdleTimer()
      } else {
        const error = new Error(response.error || 'powershell-runtime-init-failed')
        this.failReadyWaiters(error)
        this.killChild('init-failed')
      }
      return
    }
    if (id === 'init') {
      // 子进程对 init 请求的确认：无需挂起等待，静默吸收即可。
      return
    }
    const entry = this.pending.get(id)
    if (!entry) {
      logError(LOG_SCOPE, new Error(`dropped response with unknown id=${id.slice(0, 40)}`))
      return
    }
    this.pending.delete(id)
    clearTimeout(entry.timer)
    this.resetIdleTimer()
    if (response.ok) {
      entry.resolve(response.data)
    } else {
      entry.reject(new Error(response.error || 'powershell-op-failed'))
    }
  }

  private rejectPendingById(id: string, error: Error): void {
    const entry = this.pending.get(id)
    if (!entry) return
    this.pending.delete(id)
    clearTimeout(entry.timer)
    entry.reject(error)
  }

  private rejectAllPending(error: Error): void {
    const entries = [...this.pending.values()]
    this.pending.clear()
    for (const entry of entries) {
      clearTimeout(entry.timer)
      entry.reject(error)
    }
  }

  /** 子进程错误事件：spawn 失败（无 pid）走退避；已启动后的错误仅记日志。 */
  private handleChildError(error: Error): void {
    if (this.disposed) return
    if (!this.child?.pid) {
      // spawn 失败（如 ENOENT）：视同异常退出，走退避与冷却。
      this.child = null
      this.ready = false
      this.rejectAllPending(error)
      this.failReadyWaiters(error)
      this.registerRestart()
      return
    }
    logError(LOG_SCOPE, error)
  }

  /** 子进程退出：拒绝所有未决请求，退避重启或进入冷却（空闲退出除外）。 */
  private handleChildClose(code: number | null, signal: string | null): void {
    if (this.disposed) return
    const idleClose = this.idleClosing
    this.idleClosing = false
    this.child = null
    this.ready = false
    this.stdoutBuffer = ''
    this.rejectAllPending(new Error('powershell-runtime-child-exited'))
    this.failReadyWaiters(new Error('powershell-runtime-child-exited'))
    if (idleClose) return
    if (this.shuttingDown) return
    logError(LOG_SCOPE, new Error(`child exited: code=${code} signal=${signal}`))
    this.registerRestart()
  }

  /** 记录一次重启，超过每分钟上限则进入冷却；否则指数退避延迟重启。 */
  private registerRestart(): void {
    if (this.disposed) return
    const now = Date.now()
    this.restartTimes = this.restartTimes.filter((time) => now - time < 60_000)
    this.restartTimes.push(now)
    if (this.restartTimes.length > this.options.maxRestartsPerMinute) {
      this.enterCooldown()
      return
    }
    this.respawnCount += 1
    const delay = Math.min(
      this.options.respawnBaseMs * 2 ** (this.respawnCount - 1),
      this.options.respawnMaxMs
    )
    this.respawnTimer = setTimeout(() => {
      this.respawnTimer = null
      if (!this.disposed && !this.child) this.spawnChild()
    }, delay)
    this.respawnTimer.unref()
  }

  /** 冷却期间 request 直接抛错，调用方降级走旧路径；冷却结束自动恢复可用。 */
  private enterCooldown(): void {
    if (this.inCooldown) return
    this.inCooldown = true
    this.respawnCount = 0
    logError(
      LOG_SCOPE,
      new Error(
        `restart limit exceeded (${this.options.maxRestartsPerMinute}/min), cooldown ${this.options.cooldownMs}ms`
      )
    )
    this.cooldownTimer = setTimeout(() => {
      this.inCooldown = false
      this.cooldownTimer = null
      this.restartTimes = []
    }, this.options.cooldownMs)
    this.cooldownTimer.unref()
  }

  /** 空闲超时：优雅退出（关 stdin → kill），子进程 EOF 后自行退出兜底。 */
  private gracefulIdleExit(): void {
    if (!this.child || this.disposed) return
    this.idleClosing = true
    try {
      this.child.stdin?.end()
    } catch {
      /* 关闭失败由 kill 兜底 */
    }
    this.killChild('idle-exit')
  }

  private killChild(reason: string): void {
    const child = this.child
    if (!child) return
    void reason
    try {
      child.stdin?.end()
    } catch {
      /* kill 兜底 */
    }
    try {
      child.kill()
    } catch {
      /* 进程可能已退出 */
    }
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      this.gracefulIdleExit()
    }, this.options.idleExitMs)
    this.idleTimer.unref()
  }

  private clearTimers(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
    if (this.respawnTimer) {
      clearTimeout(this.respawnTimer)
      this.respawnTimer = null
    }
    if (this.cooldownTimer) {
      clearTimeout(this.cooldownTimer)
      this.cooldownTimer = null
    }
  }
}

/** 全局单例：生产代码统一从这里拿运行时。 */
export const powershellRuntime = new PowershellRuntime()
