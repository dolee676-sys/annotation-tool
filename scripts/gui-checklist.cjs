#!/usr/bin/env node
/**
 * test:gui-checklist —— 按 tests/gui-checklist.md 逐条判定 GUI 用例。
 *
 * 设计边界（不要越界）：
 * - 本脚本不复制 GUI 步骤，也不重新实现断言。真正的操作与断言在 `src/main/selftest.ts`
 *   与 `src/main/selftestGui.ts` 里，它们通过 `sendInputEvent` / `executeJavaScript`
 *   驱动自己的窗口，不抢前台、不需要真实鼠标。
 * - 本脚本只做一件事：把 selftest 打出的 `SELFTEST_*` 机读行与产出文件，映射回清单里的
 *   用例编号，逐条给出 PASS / FAIL / SKIP，并在有失败时以非 0 退出。
 * - 「SKIP 不算通过」：无 Maven、锁屏无剪贴板时，相关用例只能判 SKIP，不能算 PASS。
 *
 * 用法：node scripts/gui-checklist.cjs [--keep] [--verbose]
 *   --keep    保留上一次的 selftest 产物（默认先清空 selftest/，避免读到旧截图假绿）
 *   --verbose 额外打印被判定为 SKIP 的原因
 */
'use strict'

const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
/**
 * selftest 的产物目录有两个候选，取决于 `app.isPackaged`：
 * - 源码运行（`electron .`）通常落在仓库根 `selftest/`；
 * - 某些 Electron 版本/启动方式下 `isPackaged` 为 true，会落在 `%TEMP%/zhujie-selftest/selftest/`。
 * 脚本不猜，两个都清理、两个都探测，取本次运行产出最多的那个。
 */
const CANDIDATE_DIRS = [
  path.join(ROOT, 'selftest'),
  path.join(os.tmpdir(), 'zhujie-selftest', 'selftest')
]
let OUT_DIR = CANDIDATE_DIRS[0]
let LOG_FILE = path.join(OUT_DIR, 'gui-checklist.log')
const KEEP = process.argv.includes('--keep')
const VERBOSE = process.argv.includes('--verbose')

/**
 * 用例表。id/标题与 tests/gui-checklist.md 一一对应。
 * - markers：必须出现的 `SELFTEST_*` 标记（全部出现才算满足）；
 * - files：必须存在的截图/产物（相对 selftest/）；
 * - check：自定义判定，返回 'pass' | 'fail' | 'skip'，用于「同一标记多次出现」或「值语义」；
 * - needsMvn：无 Maven 时只能判 SKIP。
 */
const CASES = [
  { id: 'G-01', title: '应用白名单：非白名单应用不弹小框', markers: ['SELFTEST_OK'] },
  { id: 'G-02', title: '小框 preload 只暴露 3 个能力', markers: ['SELFTEST_OK'] },
  { id: 'G-03', title: '选区小框出现，点击打开面板', markers: [], files: ['chip.png', 'panel.png'] },
  { id: 'G-04', title: '面板内切换模型后追问生效', markers: [], files: ['panel-switch.png'] },
  { id: 'G-05', title: '提问小框打开提问态面板', markers: [], files: ['panel-ask.png', 'panel-ask-answer.png'] },
  {
    id: 'G-06',
    title: '多轮追问记忆 turns=2',
    markers: ['SELFTEST_TURNS'],
    check: (hits) => {
      const list = hits.get('SELFTEST_TURNS') ?? []
      return list.some((raw) => parseJson(raw)?.turns === 2) ? 'pass' : 'fail'
    }
  },
  { id: 'G-07', title: '收藏按钮写入当前问题', markers: ['SELFTEST_FAVORITE'] },
  { id: 'G-08', title: '面板 preload 无敏感能力 + 导航防护', markers: ['SELFTEST_PANEL_SECURITY'] },
  { id: 'G-09', title: '固定面板可切换', markers: [], files: ['panel-pinned.png'] },
  { id: 'G-10', title: '用量记账 4 请求 / 1600 tokens', markers: ['SELFTEST_OK'] },
  { id: 'G-11', title: '历史列表与费用估算', markers: ['SELFTEST_HISTORY'] },
  { id: 'G-12', title: '成本样本可计算', markers: ['SELFTEST_COST_SAMPLE'] },
  { id: 'G-13', title: '设置页 API Key 只回显遮蔽值', markers: ['SELFTEST_SETTINGS_SECURITY'] },
  {
    id: 'G-14',
    title: '设置各页可渲染（模型/提示词/关于）',
    markers: [],
    files: ['models.png', 'prompt.png', 'about.png']
  },
  { id: 'G-15', title: '历史线程与收藏页一致', markers: ['SELFTEST_HISTORY_THREAD', 'SELFTEST_HISTORY_FAVORITE'] },
  {
    id: 'G-16',
    title: '历史落盘与超限压缩',
    markers: [
      'SELFTEST_HISTORY_FILE',
      'SELFTEST_HISTORY_COMPACT',
      'SELFTEST_HISTORY_AFTER_COMPRESS',
      'SELFTEST_COMPRESS'
    ],
    files: ['history-full.png', 'history-compressed.png']
  },
  {
    id: 'G-17',
    title: 'Ollama 流式返回并列出模型',
    markers: ['SELFTEST_OLLAMA'],
    check: (hits) => {
      const raw = (hits.get('SELFTEST_OLLAMA') ?? [])[0]
      const payload = parseJson(raw)
      if (!payload) return 'fail'
      return (payload.streamed ?? 0) > 0 && Array.isArray(payload.models) ? 'pass' : 'fail'
    }
  },
  { id: 'G-18', title: '增强模式已删除，面板拒绝 deep', markers: ['SELFTEST_DEPTH'] },
  { id: 'G-19', title: '通用模式无编程图标/附加文件', markers: ['SELFTEST_GUI_GENERAL'] },
  { id: 'G-20', title: '通用提问问题前置', markers: ['SELFTEST_GUI_ASK_CENTERED'] },
  { id: 'G-21', title: '编程模式出现三个图标', markers: ['SELFTEST_GUI_PROGRAMMING'] },
  { id: 'G-22', title: '未勾选检查不自动编译', markers: ['SELFTEST_GUI_NO_AUTO_COMPILE'] },
  { id: 'G-23', title: '轻量/全盘互斥且一次性', markers: ['SELFTEST_OK'] },
  {
    id: 'G-24',
    title: '轻量检查执行编译且中文不乱码',
    markers: ['SELFTEST_GUI_COMPILE_OUTPUT'],
    needsMvn: true
  },
  { id: 'G-25', title: '参考项目内容进入上下文', markers: ['SELFTEST_GUI_REFERENCE'] },
  { id: 'G-26', title: '短追问不带项目块', markers: ['SELFTEST_GUI_FOLLOWUP_CHEAP'] },
  {
    id: 'G-27',
    title: '领域切换 200ms 内不回滚',
    markers: ['SELFTEST_GUI_DOMAIN_STABILITY'],
    check: (hits) => {
      const payload = parseJson((hits.get('SELFTEST_GUI_DOMAIN_STABILITY') ?? [])[0])
      if (!payload) return 'fail'
      return payload.atPoll === 'general' && payload.after200Ms === 'general' ? 'pass' : 'fail'
    }
  },
  { id: 'G-28', title: '追问去模板提示词', markers: ['SELFTEST_GUI_FOLLOWUP'] },
  { id: 'G-29', title: '切换模型不改变追问数量', markers: ['SELFTEST_GUI_MODEL_SWITCH'] },
  { id: 'G-30', title: '收藏保存完整 thread', markers: ['SELFTEST_GUI_FAVORITE'] },
  {
    id: 'G-31',
    title: '剪贴板读写探针',
    markers: ['SELFTEST_GUI_CLIPBOARD'],
    check: (hits) => {
      const payload = parseJson((hits.get('SELFTEST_GUI_CLIPBOARD') ?? [])[0])
      if (!payload) return 'fail'
      return payload.ok === true ? 'pass' : 'skip'
    }
  },
  {
    id: 'G-32',
    title: '复制完整对话内容非空',
    markers: ['SELFTEST_GUI_COPY'],
    check: (hits) => {
      const raw = (hits.get('SELFTEST_GUI_COPY') ?? [])[0]
      if (raw === 'skipped') return 'skip'
      const payload = parseJson(raw)
      if (!payload) return 'fail'
      return (payload.chars ?? 0) > 40 && (payload.separators ?? 0) > 0 ? 'pass' : 'fail'
    }
  },
  {
    id: 'G-33',
    title: '关闭面板中止编译且清空状态',
    markers: ['SELFTEST_GUI_COMPILE_CANCEL'],
    needsMvn: true
  },
  { id: 'G-34', title: '关闭面板清理窗口与活动注解', markers: ['SELFTEST_GUI_CLOSE'] },
  {
    id: 'G-35',
    title: '应用扫描结果非空',
    markers: ['SELFTEST_APPS'],
    check: (hits) => {
      const payload = parseJson((hits.get('SELFTEST_APPS') ?? [])[0])
      if (!payload) return 'fail'
      return (payload.count ?? 0) > 0 ? 'pass' : 'fail'
    }
  },
  {
    id: 'G-36',
    title: '上下文提示词构建正确',
    markers: ['SELFTEST_CONTEXT'],
    check: (hits) => {
      const payload = parseJson((hits.get('SELFTEST_CONTEXT') ?? [])[0])
      if (!payload) return 'fail'
      return payload.promptOk === true ? 'pass' : 'fail'
    }
  },
  {
    id: 'G-37',
    title: '全流程无异常，退出码 0，result.json 可解析',
    markers: ['SELFTEST_OK'],
    extra: 'result'
  }
]

/** 宽松解析一行里的 JSON；非 JSON 返回 null。 */
function parseJson(raw) {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/** 把 selftest 标准输出按 `SELFTEST_名称 负载` 收集成 name -> [负载]。 */
function parseMarkers(text) {
  const map = new Map()
  for (const line of text.split(/\r?\n/)) {
    const match = /^(SELFTEST_[A-Z0-9_]+)(?:\s+([\s\S]*))?$/.exec(line.trim())
    if (!match) continue
    const list = map.get(match[1]) ?? []
    list.push((match[2] ?? '').trim())
    map.set(match[1], list)
  }
  return map
}

/**
 * 清空上次运行产生的派生文件（截图 / result.json / 日志），避免用旧截图判新结果。
 * 只删这三类，不能整目录删除：`selftest/` 下还有受版本管理的文件（如 package-selftest.txt），
 * 整目录删除会把它们一起干掉。
 */
function resetOutDir() {
  if (KEEP) return
  for (const dir of CANDIDATE_DIRS) {
    let entries
    try {
      entries = fs.readdirSync(dir)
    } catch {
      continue
    }
    for (const name of entries) {
      if (!/\.png$/i.test(name) && name !== 'result.json' && name !== 'gui-checklist.log') continue
      try {
        fs.unlinkSync(path.join(dir, name))
      } catch (error) {
        console.warn(`[gui-checklist] 删除 ${name} 失败，继续：${error.message}`)
      }
    }
  }
}

/** 统计目录里的 png 数量，用于判断本次运行把产物写到了哪个候选目录。 */
function countPng(dir) {
  try {
    return fs.readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.png')).length
  } catch {
    return 0
  }
}

/** 选定本次产物目录：png 最多的那个；都为 0 时退回仓库根。 */
function detectOutDir() {
  const ranked = CANDIDATE_DIRS.map((dir) => ({ dir, png: countPng(dir) })).sort((a, b) => b.png - a.png)
  OUT_DIR = ranked[0].png > 0 ? ranked[0].dir : CANDIDATE_DIRS[0]
  LOG_FILE = path.join(OUT_DIR, 'gui-checklist.log')
  console.log(`[gui-checklist] 产物目录 ${OUT_DIR}（png=${ranked[0].png}）`)
}

/** 跑 npm run selftest，返回 { stdout, stderr, status, signal, error }。 */
function runSelftest() {
  const env = { ...process.env }
  // 残留该变量会让 electron.exe 以纯 Node 方式运行并立即退出。
  if (env.ELECTRON_RUN_AS_NODE !== undefined) {
    console.log('[gui-checklist] 已从子进程环境剔除 ELECTRON_RUN_AS_NODE')
    delete env.ELECTRON_RUN_AS_NODE
  }
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const options = {
    cwd: ROOT,
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 15 * 60 * 1000,
    windowsHide: true
  }
  const result =
    process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', `${npmCmd} run selftest`], options)
      : spawnSync(npmCmd, ['run', 'selftest'], options)
  return {
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
    status: typeof result.status === 'number' ? result.status : 1,
    signal: result.signal ?? null,
    error: result.error ?? null
  }
}

/** 判定单条用例。 */
function evaluate(item, markers, canCompile) {
  if (item.needsMvn && canCompile === false) return { result: 'skip', reason: '未检测到 Maven（canCompile=false）' }

  const required = item.markers ?? []
  for (const name of required) {
    const hits = markers.get(name)
    if (!hits || hits.length === 0) return { result: 'fail', reason: `缺少标记 ${name}` }
    if (hits.every((raw) => raw === 'skipped')) return { result: 'skip', reason: `${name} 标记为 skipped` }
  }

  for (const file of item.files ?? []) {
    if (!fs.existsSync(path.join(OUT_DIR, file))) return { result: 'fail', reason: `缺少产物 ${file}` }
  }

  if (item.check) {
    const verdict = item.check(markers)
    if (verdict === 'skip') return { result: 'skip', reason: '运行环境不满足（见清单前置条件）' }
    if (verdict !== 'pass') return { result: 'fail', reason: '自定义判定未通过' }
  }

  if (item.extra === 'result') {
    const resultFile = path.join(OUT_DIR, 'result.json')
    if (!fs.existsSync(resultFile)) return { result: 'fail', reason: '缺少 result.json' }
    const parsed = parseJson(fs.readFileSync(resultFile, 'utf8'))
    if (!parsed) return { result: 'fail', reason: 'result.json 不可解析' }
  }

  return { result: 'pass', reason: '' }
}

function main() {
  resetOutDir()

  const electronBin = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
  if (process.platform === 'win32' && !fs.existsSync(electronBin)) {
    console.error(`[gui-checklist] 找不到 ${electronBin}，请先执行 npm ci`)
    console.log('[gui-checklist] SUMMARY pass=0 fail=1 skip=0 total=1 exit=1')
    process.exit(1)
  }

  console.log('[gui-checklist] 运行 npm run selftest（会构建并短暂创建离屏窗口，不抢前台）')
  const startedAt = Date.now()
  const run = runSelftest()
  const elapsed = Math.round((Date.now() - startedAt) / 1000)

  process.stdout.write(run.stdout)
  process.stderr.write(run.stderr)
  if (run.error) console.error(`[gui-checklist] 子进程启动失败：${run.error.message}`)
  if (run.signal) console.error(`[gui-checklist] 子进程被信号终止：${run.signal}`)

  detectOutDir()

  try {
    fs.mkdirSync(OUT_DIR, { recursive: true })
    fs.writeFileSync(LOG_FILE, `${run.stdout}\n${run.stderr}`, 'utf8')
  } catch (error) {
    console.warn(`[gui-checklist] 写日志失败：${error.message}`)
  }

  const markers = parseMarkers(run.stdout)
  const compilePayload = parseJson((markers.get('SELFTEST_GUI_COMPILE') ?? [])[0])
  const canCompile = compilePayload ? compilePayload.canCompile !== false : undefined

  const rows = CASES.map((item) => ({ item, ...evaluate(item, markers, canCompile) }))

  console.log('')
  console.log('[gui-checklist] 用例结果')
  for (const row of rows) {
    const label = `[${row.result.toUpperCase()}]`.padEnd(8)
    console.log(`  ${row.item.id}  ${label} ${row.item.title}`)
    if (VERBOSE && row.reason) console.log(`           ↳ ${row.reason}`)
  }

  const pass = rows.filter((row) => row.result === 'pass').length
  const fail = rows.filter((row) => row.result === 'fail').length
  const skip = rows.filter((row) => row.result === 'skip').length
  const total = rows.length
  const okMarker = markers.has('SELFTEST_OK')
  const exitCode = fail === 0 && okMarker && run.status === 0 ? 0 : 1

  console.log('')
  console.log(
    `[gui-checklist] 耗时 ${elapsed}s，selftest 退出码 ${run.status}，SELFTEST_OK=${okMarker}，canCompile=${canCompile ?? 'unknown'}`
  )
  const displayDir = OUT_DIR.startsWith(ROOT) ? path.relative(ROOT, OUT_DIR) : OUT_DIR
  console.log(`[gui-checklist] 产物：${displayDir}（日志 ${path.basename(LOG_FILE)}）`)
  console.log(`[gui-checklist] SUMMARY pass=${pass} fail=${fail} skip=${skip} total=${total} exit=${exitCode}`)
  process.exit(exitCode)
}

main()
