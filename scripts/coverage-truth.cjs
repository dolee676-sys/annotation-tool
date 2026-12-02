#!/usr/bin/env node
/**
 * 真实函数覆盖率门禁 —— 修掉 c8 `--all` 的分母造假。
 *
 * 问题（2026-12-01 实测）：
 *   c8 的 `--all` 会把「一次都没被 import 过的文件」也塞进报告，但每个这样的文件
 *   只记 **1 个函数、1 条语句**（占位条目，位置固定在 1:0）。于是：
 *     - 分母被严重低估（src/main 真实函数约 600 个，c8 只报 341）
 *     - 分子恒为 0，但分母也只有 1，比值看起来没那么糟
 *   结果就是「85% 函数覆盖」这个数字既不能反映真实测试强度，也不能防止回退：
 *   把一个有 50 个函数的模块整体删掉，覆盖率反而会上升。
 *
 * 本脚本的做法：
 *   1. 文件清单以 c8 为准（include / exclude / --all 规则只写一份，不重复维护）。
 *   2. 对每个文件用 TypeScript AST 数「有函数体的函数节点」——
 *      FunctionDeclaration / FunctionExpression / ArrowFunction / 方法 / 构造器 /
 *      get / set 访问器。类型位置的函数类型（`type F = () => void`）不在其中，天然排除。
 *   3. 覆盖率分子取 c8 的真实命中数；分母取 AST 真实函数数。
 *      未加载文件（c8 占位）分子为 0、分母为 AST 数，不再享受「分母只有 1」的优待。
 *   4. 只对**函数覆盖**做门禁。语句/分支/行三维 c8 同样存在占位失真，
 *      但无法用 AST 精确还原，因此这里只打印、不判定，避免制造第二个假指标。
 *
 * 用法：
 *   node scripts/coverage-truth.cjs                  # 跑测试 + 报告 + 门禁
 *   node scripts/coverage-truth.cjs --reuse          # 复用已有 coverage/coverage-final.json
 *   node scripts/coverage-truth.cjs --min-functions=55
 */
'use strict'

const { spawnSync } = require('node:child_process')
const { existsSync, readFileSync, rmSync } = require('node:fs')
const { join, relative, sep } = require('node:path')
const ts = require('typescript')

const ROOT = join(__dirname, '..')
const COVERAGE_DIR = join(ROOT, 'coverage')
const COVERAGE_JSON = join(COVERAGE_DIR, 'coverage-final.json')

/** 与 package.json 里 test:coverage:main 完全一致的 c8 参数（改一处即可）。 */
const C8_ARGS = [
  '--reporter=json',
  '--reporter=text-summary',
  '--include=src/main/**/*.ts',
  '--exclude=src/main/selftest.ts',
  '--exclude=src/main/selftestGui.ts',
  '--exclude=src/main/selftestMock.ts',
  '--all',
  'node',
  '--test',
  'tests/**/*.test.ts'
]

/**
 * 函数覆盖率下限。只许往上调，不许往下调——这是 ratchet，不是目标值。
 * 2026-12-01 口径建立时的基线：48.83%（292/598）。
 * 补完 windows.ts 与 updates.ts 后升到 52.01%（311/598），阈值随之上调到 52。
 */
const DEFAULT_MIN_FUNCTIONS = 70

/**
 * 语句 / 分支 / 行三维的阈值。这三项直接沿用 c8 口径，原因是实测过：
 * c8 对**从未加载**的文件也会做完整的静态分析，生成真实的 statementMap
 * （`index.ts` 有 368 条语句、`updates.ts` 431 条），只是 fnMap 被 V8 的
 * 「仅上报执行过的函数」机制毁了。所以语句/分支分母可信，函数分母不可信。
 *
 * 这不是推断，可以复核：跑 `node -e "console.log(Object.keys(require('./coverage/coverage-final.json')[<某未加载文件>].statementMap).length)"`。
 */
const DEFAULT_MIN_STATEMENTS = 60
const DEFAULT_MIN_BRANCHES = 72

/**
 * c8 `--all` 对「从未被加载」的文件生成的是一个名为 `(empty-report)` 的伪函数，
 * 其 loc 覆盖整个文件、命中数为 0。它不是真实函数，必须从分子分母里剔掉。
 *
 * 更根本的问题：V8 的覆盖率数据**只包含被执行过的函数**。所以一个文件只要被
 * import 过，c8 的 fnMap 里就只剩下「至少执行过一次」的函数 —— 分母天然偏向 100%。
 * 这就是为什么 c8 报 85% 而真实只有 48%：`ipcPanel.ts` 有 16 个函数，c8 只记了 1 个。
 */
const EMPTY_REPORT = '(empty-report)'

/** 位置比较：a 在 b 之后（含相等）。 */
function afterOrEqual(a, b) {
  return a.line > b.line || (a.line === b.line && a.column >= b.column)
}

/** 位置比较：a 在 b 之前（含相等）。 */
function beforeOrEqual(a, b) {
  return a.line < b.line || (a.line === b.line && a.column <= b.column)
}

/**
 * 判定一个函数是否被覆盖。
 *
 * 为什么不用 c8 的 `f` 命中数当唯一依据：**V8 会把小函数内联**，内联后
 * 连「执行过」都不上报。实测 `ipcRegistration.ts` 语句覆盖 135/135 = 100%，
 * 但 c8 的 fnMap 只记到 6 个函数（执行了 13 个）—— 直接用 f 会系统性低估。
 *
 * 所以按可信度分三级：
 * 1. 函数体内有语句 → 看这些语句有没有命中。语句级数据是 c8 静态分析的，完整可信。
 * 2. 函数体内没有语句（`() => x()` 这种表达式体）但 c8 有函数记录 → 用 f 命中数。
 * 3. 两者都没有 → **无法判定**。V8 内联抹掉了证据，任何猜测都是编数字，
 *    因此不计入分母，单独统计数量并打印出来，让人知道有多少属于这种情况。
 *
 * @returns {{ covered: boolean, undecidable: boolean }}
 */
function judgeFunction(fn, statements, c8HitsByLine) {
  const fnStart = { line: fn.startLine, column: fn.startCol }
  const fnEnd = { line: fn.endLine, column: fn.endCol }
  const inside = statements.filter(
    (stmt) =>
      afterOrEqual({ line: stmt.startLine, column: stmt.startCol }, fnStart) &&
      beforeOrEqual({ line: stmt.endLine, column: stmt.endCol }, fnEnd)
  )
  if (inside.length > 0) {
    return { covered: inside.some((stmt) => stmt.hits > 0), undecidable: false }
  }
  const hits = c8HitsByLine.get(fn.startLine)
  if (hits === undefined) return { covered: false, undecidable: true }
  return { covered: hits > 0, undecidable: false }
}

/**
 * 用 TypeScript AST 收集一个文件里「有函数体的函数节点」，带上源码范围。
 * 只收有 body 的：`declare function f(): void` 与重载签名没有函数体，运行时不存在，
 * 计入分母会让覆盖率永远无法达标。
 *
 * @returns {{ startLine: number, startCol: number, endLine: number, endCol: number, name: string }[]}
 *          行列均为 1-based line / 0-based column，与 istanbul 的 location 对齐。
 */
function collectFunctions(absolutePath) {
  const source = readFileSync(absolutePath, 'utf8')
  const sourceFile = ts.createSourceFile(
    absolutePath,
    source,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    absolutePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )

  const functions = []
  const positionOf = (node, useEnd) => {
    const p = sourceFile.getLineAndCharacterOfPosition(useEnd ? node.getEnd() : node.getStart())
    return { line: p.line + 1, column: p.character }
  }

  const visit = (node) => {
    const isFunctionLike =
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isConstructorDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node)
    if (isFunctionLike && node.body) {
      const start = positionOf(node, false)
      const end = positionOf(node, true)
      const parentName = node.parent && node.parent.name ? node.parent.name.getText() : ''
      functions.push({
        startLine: start.line,
        startCol: start.column,
        endLine: end.line,
        endCol: end.column,
        name: node.name ? node.name.getText() : parentName || '(anonymous)'
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return functions
}

/** 把绝对路径变成报告里好读的 `src/main/index.ts` 形式。 */
function displayName(absolutePath) {
  const rel = relative(ROOT, absolutePath)
  return rel.split(sep).join('/')
}

function runC8() {
  const c8Bin = join(ROOT, 'node_modules', 'c8', 'bin', 'c8.js')
  if (!existsSync(c8Bin)) {
    console.error(`找不到 c8：${c8Bin}（先 npm install）`)
    process.exit(1)
  }
  if (existsSync(COVERAGE_JSON)) rmSync(COVERAGE_JSON)
  const result = spawnSync(process.execPath, [c8Bin, ...C8_ARGS], {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env
  })
  if (result.status !== 0) {
    // 测试本身失败就直接透传退出码：这时候覆盖率没有意义，不要用覆盖率错误盖住测试错误。
    console.error('\n[cov-truth] 测试未通过，跳过覆盖率判定。')
    process.exit(result.status ?? 1)
  }
}

function main() {
  const argv = process.argv.slice(2)
  const reuse = argv.includes('--reuse')
  const minArg = argv.find((item) => item.startsWith('--min-functions='))
  const minFunctions = minArg ? Number(minArg.split('=')[1]) : DEFAULT_MIN_FUNCTIONS

  if (!reuse) runC8()

  if (!existsSync(COVERAGE_JSON)) {
    console.error(`[cov-truth] 缺少 ${displayName(COVERAGE_JSON)}，请先不带 --reuse 跑一次。`)
    process.exit(1)
  }

  const coverage = JSON.parse(readFileSync(COVERAGE_JSON, 'utf8'))
  const files = Object.keys(coverage)

  if (files.length === 0) {
    // 一个文件都没采到，说明测试 glob 没匹配上（或 c8 配置被改坏）。
    // 这时候 percent 会算成 0，虽然也会红灯，但报错信息会误导人去查覆盖率而不是查 glob。
    console.error('[cov-truth] coverage-final.json 为空：测试没有采集到任何文件，请检查 include 与测试 glob。')
    process.exit(1)
  }

  let totalFunctions = 0
  let coveredFunctions = 0
  let undecidableFunctions = 0
  let totalStatements = 0
  let coveredStatements = 0
  let totalBranches = 0
  let coveredBranches = 0
  const rows = []
  const neverLoadedRows = []
  const undecidableRows = []

  for (const file of files) {
    const fileCoverage = coverage[file]
    const functions = collectFunctions(file)

    // c8 的函数记录按行索引，用于「函数体里没有语句」时的兜底判定。
    const c8HitsByLine = new Map()
    for (const [id, fn] of Object.entries(fileCoverage.fnMap ?? {})) {
      if (fn.name === EMPTY_REPORT) continue
      c8HitsByLine.set(fn.decl.start.line, fileCoverage.f?.[id] ?? 0)
    }

    const statements = Object.entries(fileCoverage.statementMap ?? {}).map(([id, loc]) => ({
      startLine: loc.start.line,
      startCol: loc.start.column,
      endLine: loc.end.line,
      endCol: loc.end.column,
      hits: fileCoverage.s?.[id] ?? 0
    }))

    let fileCovered = 0
    let fileTotal = 0
    let fileUndecidable = 0
    for (const fn of functions) {
      const verdict = judgeFunction(fn, statements, c8HitsByLine)
      if (verdict.undecidable) {
        fileUndecidable += 1
        continue
      }
      fileTotal += 1
      if (verdict.covered) fileCovered += 1
    }

    totalFunctions += fileTotal
    coveredFunctions += fileCovered
    undecidableFunctions += fileUndecidable

    // 语句与分支：c8 口径（分母可信，见文件头的复核方法）。
    const statementCounts = Object.values(fileCoverage.s ?? {})
    totalStatements += statementCounts.length
    coveredStatements += statementCounts.filter((count) => count > 0).length
    for (const counts of Object.values(fileCoverage.b ?? {})) {
      totalBranches += counts.length
      coveredBranches += counts.filter((count) => count > 0).length
    }

    // 完全没有函数的纯类型/纯常量文件不进报告，省得读报告的人困惑。
    if (fileTotal === 0 && fileUndecidable === 0) continue
    const row = {
      file: displayName(file),
      covered: fileCovered,
      total: fileTotal,
      undecidable: fileUndecidable
    }
    rows.push(row)
    if (fileTotal === 0) undecidableRows.push(row)
    else if (fileCovered === 0) neverLoadedRows.push(row)
  }

  const percent = totalFunctions === 0 ? 0 : (coveredFunctions / totalFunctions) * 100
  // 门禁用最保守口径：**无法判定的函数算未覆盖**。
  // 只统计「可判定范围」会得到一个好看的数（约 79%），但那是靠把 126 个
  // 最薄的转发函数剔出分母换来的，等于换个方式把分母做小。
  const strictTotal = totalFunctions + undecidableFunctions
  const strictPercent = strictTotal === 0 ? 0 : (coveredFunctions / strictTotal) * 100
  const statementPercent = totalStatements === 0 ? 0 : (coveredStatements / totalStatements) * 100
  const branchPercent = totalBranches === 0 ? 0 : (coveredBranches / totalBranches) * 100

  // ── 报告 ──────────────────────────────────────────────────────────────
  console.log('\n================ 真实覆盖率 ================')
  console.log(
    `Functions : ${strictPercent.toFixed(2)}%（${coveredFunctions}/${strictTotal}，` +
      '分母 = 全部 AST 函数，无法判定的算未覆盖 ← 门禁用这个）'
  )
  console.log(
    `            同一份数据若只算可判定范围：${percent.toFixed(2)}%（` +
      `${coveredFunctions}/${totalFunctions}），参考值，不作为门禁依据。`
  )
  console.log(
    `Statements: ${statementPercent.toFixed(2)}%（${coveredStatements}/${totalStatements}，c8 口径）`
  )
  console.log(`Branches  : ${branchPercent.toFixed(2)}%（${coveredBranches}/${totalBranches}，c8 口径）`)
  console.log('（TS 下 c8 的 Lines 与 Statements 同值，不重复列。）')

  if (undecidableFunctions > 0) {
    console.log(
      `\n另有 ${undecidableFunctions} 个函数无法判定是否执行过：` +
        '它们是表达式体的一行转发（如 `() => updater.check()`），V8 内联后既不报' +
        '「执行过」，函数体内也没有可匹配的语句。门禁口径把它们**算作未覆盖**，' +
        '宁严勿松；上面第二行是「把它们排除后」的参考值。'
    )
    const worstUndecidable = undecidableRows
      .sort((a, b) => b.undecidable - a.undecidable)
      .slice(0, 6)
    for (const row of worstUndecidable) {
      console.log(`  ${row.file.padEnd(34)} ${row.undecidable} 个无法判定`)
    }
  }

  if (neverLoadedRows.length > 0) {
    const neverRows = [...neverLoadedRows].sort((a, b) => b.total - a.total)
    const neverTotal = neverRows.reduce((sum, row) => sum + row.total + row.undecidable, 0)
    console.log(`\n0 覆盖的文件 ${neverRows.length} 个（合计 ${neverTotal} 个函数全部未覆盖）：`)
    for (const row of neverRows) {
      const suffix = row.undecidable > 0 ? `（其中 ${row.undecidable} 个无法判定）` : ''
      console.log(
        `  ${row.file.padEnd(34)} 0/${row.total + row.undecidable}${suffix}`
      )
    }
  }

  const worst = rows
    .filter((row) => row.covered > 0 && row.total >= 5 && row.covered / row.total < 0.5)
    .sort((a, b) => a.covered / a.total - b.covered / b.total)
    .slice(0, 10)
  if (worst.length > 0) {
    console.log('\n已加载但覆盖偏低（<50%，且函数数 ≥5）：')
    for (const row of worst) {
      console.log(
        `  ${row.file.padEnd(34)} ${row.covered}/${row.total}  ` +
          `${((row.covered / row.total) * 100).toFixed(0)}%`
      )
    }
  }

  // c8 自己的数字打出来做对照，让「差多少」这件事可复核，而不是听我说。
  const c8Total = files.reduce((sum, file) => sum + Object.keys(coverage[file].fnMap ?? {}).length, 0)
  const c8Covered = files.reduce(
    (sum, file) => sum + Object.values(coverage[file].f ?? {}).filter((count) => count > 0).length,
    0
  )
  console.log(
    `\n对照：c8 自己的函数覆盖率 ${((c8Covered / c8Total) * 100).toFixed(2)}%` +
      `（${c8Covered}/${c8Total}）—— 分母只含「执行过的函数」，偏乐观。`
  )

  // ── 门禁 ──────────────────────────────────────────────────────────────
  const failures = []
  if (strictPercent < minFunctions) {
    failures.push(`函数覆盖 ${strictPercent.toFixed(2)}% < ${minFunctions}%`)
  }
  if (statementPercent < DEFAULT_MIN_STATEMENTS) {
    failures.push(`语句覆盖 ${statementPercent.toFixed(2)}% < ${DEFAULT_MIN_STATEMENTS}%`)
  }
  if (branchPercent < DEFAULT_MIN_BRANCHES) {
    failures.push(`分支覆盖 ${branchPercent.toFixed(2)}% < ${DEFAULT_MIN_BRANCHES}%`)
  }

  console.log(
    `\n门禁：函数 ≥ ${minFunctions}%、语句 ≥ ${DEFAULT_MIN_STATEMENTS}%、分支 ≥ ${DEFAULT_MIN_BRANCHES}%`
  )
  if (failures.length > 0) {
    for (const failure of failures) console.error(`[cov-truth] 未达标：${failure}`)
    process.exit(1)
  }
  console.log('[cov-truth] 通过。')
}

main()
