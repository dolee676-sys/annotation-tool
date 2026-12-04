import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CS_SIGNATURE_FOREGROUND,
  CS_SIGNATURE_TITLE,
  PS_FUNCTION_ADD_CANDIDATE,
  PS_FUNCTION_INVOKE_SELECTION_OP,
  PS_FUNCTION_INVOKE_TITLE_OP,
  PS_FUNCTION_TITLE_OF,
  PS_PREAMBLE,
  PS_RUNTIME_LOOP,
  PS_UIAUTOMATION_ASSEMBLIES,
  buildAddTypeBlock,
  buildBootstrapScript,
  buildLegacySelectionScript,
  buildLegacyTitleScript
} from '../src/main/powershellScripts.ts'

/**
 * PowerShell 脚本共享模块测试。
 *
 * 这组用例守的是「一份定义、两处消费」这个结构性约束，而不是 PowerShell 的实际行为：
 * 1. 四个公开函数 + 两套 C# 类型必须真的出现在共享模块里，且各自只出现一次；
 * 2. `src/main` 下不允许再出现第二份同名定义（这是本次去重要解决的具体问题，
 *    只靠人眼 review 会回退，必须用断言钉住）；
 * 3. 两个消费方（常驻 runtime / legacy context）确实复用了同一份字符串常量，
 *    参数拼接与输出形态（JSON 字段、失败出口）保持在改造前的语义。
 *
 * 真实 PowerShell 行为由 powershellRuntime.test.ts（常驻协议）与
 * contextRuntime.test.ts（legacy 回退）覆盖，这里不 spawn 子进程。
 */

/** 仓库内 `src/main` 的绝对路径（相对本测试文件定位，不依赖 cwd）。 */
const SRC_MAIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main')

/** 共享模块的文件名：唯一定义必须落在这里。 */
const SHARED_MODULE_NAME = 'powershellScripts.ts'

/**
 * 递归收集 `src/main` 下所有 `.ts` 源码文件。
 *
 * @returns 源码文件绝对路径列表（未排序，调用方无需依赖顺序）
 */
function listSourceFiles(): string[] {
  const files: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.name.endsWith('.ts')) {
        files.push(full)
      }
    }
  }
  walk(SRC_MAIN)
  return files
}

/**
 * 统计子串出现次数（按字面量，不用正则，避免被函数名里的特殊字符干扰）。
 *
 * @param text 被搜索的文本
 * @param needle 目标子串
 * @returns 出现次数
 */
function countOccurrences(text: string, needle: string): number {
  if (needle.length === 0) return 0
  let count = 0
  let index = text.indexOf(needle)
  while (index >= 0) {
    count += 1
    index = text.indexOf(needle, index + needle.length)
  }
  return count
}

/** 断言 `text` 里某个子串恰好出现 `expected` 次。 */
function assertOccurrences(text: string, needle: string, expected: number, label: string): void {
  const actual = countOccurrences(text, needle)
  assert.equal(actual, expected, `${label}：期望「${needle}」出现 ${expected} 次，实测 ${actual} 次`)
}

test('共享片段：四个公开函数与两套 C# 类型都在共享模块里各出现一次', () => {
  const source = readFileSync(join(SRC_MAIN, SHARED_MODULE_NAME), 'utf8')
  assertOccurrences(source, 'function TitleOf', 1, '共享模块')
  assertOccurrences(source, 'function Invoke-TitleOp', 1, '共享模块')
  assertOccurrences(source, 'function Invoke-SelectionOp', 1, '共享模块')
  assertOccurrences(source, 'function Add-Candidate', 1, '共享模块')
  assertOccurrences(source, 'public class ZhujieTitle', 1, '共享模块')
  assertOccurrences(source, 'public class ZhujieForeground', 1, '共享模块')
})

test('去重结果：src/main 里同名函数/类型定义只在共享模块出现一次', () => {
  const patterns = [
    'function TitleOf',
    'function Invoke-TitleOp',
    'function Invoke-SelectionOp',
    'function Add-Candidate',
    'public class ZhujieTitle',
    'public class ZhujieForeground'
  ]
  const files = listSourceFiles()
  for (const pattern of patterns) {
    const hits = files.filter((file) => countOccurrences(readFileSync(file, 'utf8'), pattern) > 0)
    assert.deepEqual(
      hits.map((file) => file.split(/[\\/]/).pop()),
      [SHARED_MODULE_NAME],
      `「${pattern}」只允许出现在 ${SHARED_MODULE_NAME}，实际出现在：${hits.join(', ') || '（无）'}`
    )
  }
})

test('去重结果：runtime 与 context 不再各自内联 PowerShell 脚本头', () => {
  const runtime = readFileSync(join(SRC_MAIN, 'powershellRuntime.ts'), 'utf8')
  const context = readFileSync(join(SRC_MAIN, 'context.ts'), 'utf8')
  // 脚本头（错误策略 + 编码设置）只在共享模块出现；两个消费方只调拼接函数。
  assert.equal(countOccurrences(runtime, "$ErrorActionPreference='Stop'"), 0, 'runtime 不应内联脚本头')
  assert.equal(countOccurrences(context, "$ErrorActionPreference='Stop'"), 0, 'context 不应内联脚本头')
  assert.match(runtime, /buildBootstrapScript\(\)/)
  assert.match(context, /buildLegacyTitleScript\(/)
  assert.match(context, /buildLegacySelectionScript\(/)
})

test('引导脚本：包含全部共享片段，并保留常驻协议的 ready 行与请求循环', () => {
  const script = buildBootstrapScript()
  // 与共享常量逐字同源：证明没有第二份拼接副本。
  assert.ok(script.includes(PS_PREAMBLE))
  assert.ok(script.includes(PS_UIAUTOMATION_ASSEMBLIES))
  assert.ok(script.includes(CS_SIGNATURE_TITLE))
  assert.ok(script.includes(CS_SIGNATURE_FOREGROUND))
  assert.ok(script.includes(PS_FUNCTION_TITLE_OF))
  assert.ok(script.includes(PS_FUNCTION_INVOKE_TITLE_OP))
  assert.ok(script.includes(PS_FUNCTION_ADD_CANDIDATE))
  assert.ok(script.includes(PS_FUNCTION_INVOKE_SELECTION_OP))
  assert.ok(script.includes(PS_RUNTIME_LOOP))
  // 协议要素：ready 行、单行 JSON 响应、父进程心跳、退出码。
  assert.ok(script.includes('Write-ResponseLine \'{"id":"__ready__","ok":true,"data":"ready"}\''))
  assert.ok(script.includes('while ($true)'))
  assert.ok(script.includes('ConvertTo-Json -Compress -Depth 6'))
  assert.ok(script.includes('$script:parentProc.HasExited'))
  assert.ok(script.trimEnd().endsWith('exit 0'))
})

test('引导脚本：title/selection 由请求 args 传参，不再内联坐标字面量', () => {
  const script = buildBootstrapScript()
  assert.ok(script.includes("'title' { $data = Invoke-TitleOp ([int]$req.args.pointX) ([int]$req.args.pointY) }"))
  assert.ok(
    script.includes(
      "'selection' {\n        $data = Invoke-SelectionOp ([int]$req.args.pointX) ([int]$req.args.pointY) ([int]$req.args.before) ([int]$req.args.after) ([string]$req.args.selectedB64)"
    )
  )
  // 常驻脚本里不应出现 legacy 才有的一次性输出方式。
  assert.equal(countOccurrences(script, 'Invoke-TitleOp $pointX $pointY'), 0)
})

test('legacy 标题脚本：按坐标拼参、复用标题函数、只编译标题类型', () => {
  const script = buildLegacyTitleScript(12, -3)
  assert.ok(script.startsWith(PS_PREAMBLE), '脚本必须以共享脚本头开始')
  assert.ok(script.includes(CS_SIGNATURE_TITLE))
  assert.ok(script.includes(PS_FUNCTION_TITLE_OF))
  assert.ok(script.includes(PS_FUNCTION_INVOKE_TITLE_OP))
  assert.ok(script.includes('$pointX = 12'))
  assert.ok(script.includes('$pointY = -3'))
  assert.ok(script.includes('Invoke-TitleOp $pointX $pointY'), '末尾调用共享函数，输出即标题')
  // 标题路径不需要 UIAutomation，也不该带常驻协议。
  assert.equal(countOccurrences(script, 'UIAutomationClient'), 0)
  assert.equal(countOccurrences(script, 'ZhujieForeground'), 0)
  assert.equal(countOccurrences(script, 'while ($true)'), 0)
  assert.equal(countOccurrences(script, '__ready__'), 0)
})

test('legacy 选区脚本：注入 before/after/坐标/Base64，并复用选区函数', () => {
  const script = buildLegacySelectionScript({
    pointX: -1,
    pointY: 480,
    before: 300,
    after: 300,
    selectedB64: 'YWJj'
  })
  assert.ok(script.startsWith(PS_PREAMBLE))
  assert.ok(script.includes(PS_UIAUTOMATION_ASSEMBLIES))
  assert.ok(script.includes(CS_SIGNATURE_FOREGROUND))
  assert.ok(script.includes(PS_FUNCTION_ADD_CANDIDATE))
  assert.ok(script.includes(PS_FUNCTION_INVOKE_SELECTION_OP))
  assert.ok(script.includes('$pointX = -1'))
  assert.ok(script.includes('$pointY = 480'))
  assert.ok(script.includes('$before = 300'))
  assert.ok(script.includes('$after = 300'))
  assert.ok(script.includes("$selectedB64 = 'YWJj'"))
  assert.ok(script.includes('Invoke-SelectionOp $pointX $pointY $before $after $selectedB64'))
})

test('legacy 选区脚本：返回结构不变（含 no-text-pattern-with-selection 与失败出口）', () => {
  const script = buildLegacySelectionScript({
    pointX: -1,
    pointY: -1,
    before: 300,
    after: 300,
    selectedB64: ''
  })
  // 成功形态：hashtable 字段集合回到改造前一致。
  assert.ok(script.includes('text = $text'))
  assert.ok(script.includes('selected = $selected'))
  assert.ok(script.includes('method = $method'))
  assert.ok(script.includes('windowTitle = $windowTitle'))
  // 失败形态：throw 文案与 catch 里输出的 JSON 字段不变。
  assert.ok(script.includes("throw 'no-text-pattern-with-selection'"))
  assert.ok(script.includes('ok = $false; error = $_.Exception.Message; windowTitle = $windowTitle'))
  // 输出方式不变：单行 JSON。
  assert.ok(script.includes('$result | ConvertTo-Json -Compress'))
  assert.equal(countOccurrences(script, '-Depth 6'), 0, 'legacy 输出不带 -Depth（与改造前一致）')
})

test('buildAddTypeBlock：here-string 定界符与静默编译片段逐字稳定', () => {
  const block = buildAddTypeBlock('sigDemo', 'public class Demo { }')
  assert.equal(
    block,
    `$sigDemo = @"
public class Demo { }
"@
try { Add-Type -TypeDefinition $sigDemo -ErrorAction SilentlyContinue } catch { }`
  )
})

test('拼接函数是纯函数：同一入参多次调用得到完全相同的字符串', () => {
  assert.equal(buildBootstrapScript(), buildBootstrapScript())
  assert.equal(buildLegacyTitleScript(5, 6), buildLegacyTitleScript(5, 6))
  const args = { pointX: 1, pointY: 2, before: 300, after: 300, selectedB64: 'eA==' }
  assert.equal(buildLegacySelectionScript(args), buildLegacySelectionScript(args))
  // 不同入参必须产生不同脚本（参数确实被拼进去了，不是被常量吞掉）。
  assert.notEqual(buildLegacyTitleScript(1, 2), buildLegacyTitleScript(2, 1))
})
