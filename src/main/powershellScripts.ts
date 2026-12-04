/**
 * PowerShell 脚本片段单一来源。
 *
 * 背景：`powershellRuntime.ts` 的常驻引导脚本与 `context.ts` 的 legacy 一次性脚本
 * 曾各自内联一份 `ZhujieTitle` / `ZhujieForeground`（C# P/Invoke）、`TitleOf`、
 * `Invoke-TitleOp`、`Invoke-SelectionOp`。两份副本一字不改地维护是 P0 隐患：
 * 修一处 bug（比如选区匹配规则）必须记得同时改另一处，漏改就出现
 * 「常驻路径修好了、回退路径还是老行为」的分裂。
 *
 * 本模块把脚本切成语义独立的片段常量，两份消费方按需拼接：
 *   - 常驻运行时：`buildBootstrapScript()` —— 编译两套 C# 类型、定义全部函数、
 *     再挂上「ready 行 + 请求循环 + 父进程心跳」的常驻协议；
 *   - legacy 标题：`buildLegacyTitleScript(pointX, pointY)` —— 只编译标题类型，
 *     末尾调用 `Invoke-TitleOp`，输出即标题字符串；
 *   - legacy 选区：`buildLegacySelectionScript(args)` —— 编译窗口类型，末尾调用
 *     `Invoke-SelectionOp` 并 `ConvertTo-Json -Compress`，输出形态与旧脚本一致。
 *
 * 约定：片段常量只是**字符串**，不含任何运行时逻辑；拼接函数是纯函数
 * （同一入参必得同一字符串），因此可以直接单测，无需 spawn PowerShell。
 *
 * 注意：改动任何片段都等价于同时改动常驻与回退两条路径的行为，必须两边一起验证。
 */

/** 统一的脚本头：错误策略 + UTF-8 控制台输出编码（保证中文标题不乱码）。 */
export const PS_PREAMBLE = `$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8`

/** 选区相关脚本需要加载的 UIAutomation 程序集（标题路径不需要，保持不加载）。 */
export const PS_UIAUTOMATION_ASSEMBLIES = `Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes`

/**
 * 标题用的 C# 类型定义（Add-Type -TypeDefinition 的源码）。
 * 用 Win32 GetWindowText 而非 UIA：IDEA 等应用不暴露 UIA 文本但窗口标题仍在。
 */
export const CS_SIGNATURE_TITLE = `using System;
using System.Text;
using System.Runtime.InteropServices;
public class ZhujieTitle {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hwnd, StringBuilder buf, int max);
}`

/**
 * 选区用的 C# 类型定义：只需要窗口句柄相关的三个 P/Invoke，不带 StringBuilder。
 * 与标题类型分成两个 class（而不是一个合并类型），保持与旧脚本逐字等价：
 * 两个 class 的嵌套 POINT 结构互不影响。
 */
export const CS_SIGNATURE_FOREGROUND = `using System;
using System.Runtime.InteropServices;
public class ZhujieForeground {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
}`

/** 读窗口标题：句柄为 0 时返回空串。 */
export const PS_FUNCTION_TITLE_OF = `function TitleOf($hwnd) {
  if ($hwnd -eq [IntPtr]::Zero) { return '' }
  $sb = New-Object System.Text.StringBuilder 512
  [void][ZhujieTitle]::GetWindowTextW($hwnd, $sb, 512)
  return $sb.ToString()
}`

/**
 * 标题操作：优先取「划词坐标命中的窗口」的顶层祖先标题，取不到再退回前台窗口。
 * 参数由调用方传入（常驻路径来自请求 args，legacy 路径来自脚本变量），语义不变。
 */
export const PS_FUNCTION_INVOKE_TITLE_OP = `function Invoke-TitleOp {
  param([int]$pointX, [int]$pointY)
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
}`

/** 候选元素去重加入（按 Equals 判重，异常吞掉），仅供 Invoke-SelectionOp 使用。 */
export const PS_FUNCTION_ADD_CANDIDATE = `function Add-Candidate($list, $element) {
  if ($null -eq $element) { return }
  foreach ($existing in $list) {
    try { if ($existing.Equals($element)) { return } } catch { }
  }
  [void]$list.Add($element)
}`

/**
 * 选区取词：TextPattern 选区 → 文档全文按选中文字定位 → 前后文截断。
 * 返回 hashtable（成功/失败两种形态），由调用方决定如何序列化：
 * 常驻路径交给协议层 `ConvertTo-Json -Depth 6`，legacy 路径直接 `-Compress`。
 * 失败出口固定为 `ok=$false` + `error=$_.Exception.Message` + `windowTitle`。
 */
export const PS_FUNCTION_INVOKE_SELECTION_OP = `function Invoke-SelectionOp {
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
}`

/**
 * 常驻协议层：ready 行 + 请求循环 + 父进程心跳。
 * 这一段**只属于常驻运行时**（legacy 一次性脚本跑完就退出，没有协议），
 * 从 powershellRuntime.ts 的 BOOTSTRAP_SCRIPT 原样搬来，未做任何改动。
 */
export const PS_RUNTIME_LOOP = `$script:parentProc = $null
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
exit 0`

/** legacy 选区脚本的入参（与 context.ts 的调用参数一一对应）。 */
export interface LegacySelectionScriptArgs {
  /** 划词坐标 X；-1 表示未知（不按坐标取窗口）。 */
  pointX: number
  /** 划词坐标 Y；-1 表示未知。 */
  pointY: number
  /** 选中文字前保留的字符数。 */
  before: number
  /** 选中文字后保留的字符数（当前实现等于 before）。 */
  after: number
  /** 选中文字的 UTF-8 Base64（Node 侧编码，PowerShell 侧解码）。 */
  selectedB64: string
}

/**
 * 生成「Add-Type 编译 C# 源码」的片段。
 * 编译失败用 SilentlyContinue 吞掉：调用侧本来就有 try/catch 兜底，
 * 与旧脚本保持一致（不因为类型已存在或编译告警就中断脚本）。
 *
 * @param variableName 存放 C# 源码的 PowerShell 变量名（不含 `$`）
 * @param csSource C# 源码（不含 here-string 的定界符）
 * @returns 可直接拼进脚本的片段
 */
export function buildAddTypeBlock(variableName: string, csSource: string): string {
  return `$${variableName} = @"
${csSource}
"@
try { Add-Type -TypeDefinition $${variableName} -ErrorAction SilentlyContinue } catch { }`
}

/**
 * 常驻运行时的完整引导脚本。
 *
 * 结构（顺序不可随意调整：程序集要先于类型编译，函数要先于循环）：
 * 编码设置 → UIAutomation 程序集 → 两套 C# 类型 → 四个函数 → ready 行 → 请求循环。
 *
 * @returns 交给 `powershell.exe -Command` 的完整脚本
 */
export function buildBootstrapScript(): string {
  return `${PS_PREAMBLE}
${PS_UIAUTOMATION_ASSEMBLIES}
${buildAddTypeBlock('sigTitle', CS_SIGNATURE_TITLE)}
${buildAddTypeBlock('sigForeground', CS_SIGNATURE_FOREGROUND)}

${PS_FUNCTION_TITLE_OF}

${PS_FUNCTION_INVOKE_TITLE_OP}

${PS_FUNCTION_ADD_CANDIDATE}

${PS_FUNCTION_INVOKE_SELECTION_OP}

${PS_RUNTIME_LOOP}
`
}

/**
 * legacy 标题脚本（常驻 helper 失败时的回退路径）。
 *
 * 只加载标题所需的 C# 类型与两个函数，末尾调用 `Invoke-TitleOp`：
 * PowerShell 会把函数返回值写到 stdout，Node 侧 `stdout.trim()` 后即为标题，
 * 与旧脚本「最后一行输出 `$title`」等价。
 *
 * @param pointX 划词坐标 X；-1 表示未知
 * @param pointY 划词坐标 Y；-1 表示未知
 * @returns 交给 `powershell.exe -Command` 的完整脚本
 */
export function buildLegacyTitleScript(pointX: number, pointY: number): string {
  return `${PS_PREAMBLE}
${buildAddTypeBlock('sigTitle', CS_SIGNATURE_TITLE)}

${PS_FUNCTION_TITLE_OF}

${PS_FUNCTION_INVOKE_TITLE_OP}

$pointX = ${pointX}
$pointY = ${pointY}
Invoke-TitleOp $pointX $pointY
`
}

/**
 * legacy 选区脚本（常驻 helper 失败时的回退路径）。
 *
 * 与旧脚本的差异只在于「取词逻辑从脚本顶层挪进共享函数」：
 * - 参数改成脚本变量后按位置传参，值与原脚本内联的字面量完全相同；
 * - 输出仍是 `ConvertTo-Json -Compress` 的单行 JSON（字段集合与顺序不变），
 *   失败出口仍是 `ok=$false` + `error` + `windowTitle`；
 * - Base64 解码仍在函数 `try` 之外：解码失败时函数抛出，由脚本外层 catch
 *   输出 `{ok:false, error, windowTitle:''}`，与旧脚本一致。
 *
 * @param args 与 `getSelectionContextLegacy` 的形参一一对应
 * @returns 交给 `powershell.exe -Command` 的完整脚本
 */
export function buildLegacySelectionScript(args: LegacySelectionScriptArgs): string {
  const { pointX, pointY, before, after, selectedB64 } = args
  return `${PS_PREAMBLE}
${PS_UIAUTOMATION_ASSEMBLIES}
${buildAddTypeBlock('sigForeground', CS_SIGNATURE_FOREGROUND)}

${PS_FUNCTION_ADD_CANDIDATE}

${PS_FUNCTION_INVOKE_SELECTION_OP}

$pointX = ${pointX}
$pointY = ${pointY}
$before = ${before}
$after = ${after}
$selectedB64 = '${selectedB64}'
$windowTitle = ''
try {
  $result = Invoke-SelectionOp $pointX $pointY $before $after $selectedB64
  $result | ConvertTo-Json -Compress
} catch {
  @{ ok = $false; error = $_.Exception.Message; windowTitle = $windowTitle } | ConvertTo-Json -Compress
}
`
}
