#!/usr/bin/env node
/**
 * pretest 守卫：断言 `npm test` 实际使用的测试 glob 至少匹配 1 个文件。
 *
 * 为什么需要它：
 * `node --test` 对「一个文件都没匹配到」返回 exit 0 并打印 `# tests 0`。
 * 也就是说，只要 glob 写错（拼错目录、改了后缀、路径挪走），`npm test` 会
 * 静默变绿，什么都没验证却告诉所有人「测试通过」。这是最坏的一类假绿：
 * 失败被包装成了成功。
 *
 * 为什么是「按 package.json 解析 glob」而不是硬编码一份清单：
 * 守卫与真实执行必须共用同一个 glob，否则就是两份各自漂移的常量——
 * 改了 test 忘了改守卫，守卫继续绿，问题原样存在。因此这里读 package.json，
 * 从 scripts.test 里把 glob 解析出来（唯一数据源），失败时明确报出解析结果，
 * 让漂移在第一步就暴露，而不是靠人记得同步。
 *
 * 约束：本脚本只做「枚举 + 断言」，不自己拼测试文件清单去跑，
 * 也不把匹配结果写死；新增测试文件会自动纳入。
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

/** 日志前缀，便于在 pretest 输出里一眼定位。 */
const TAG = '[assert-tests-exist]'

/** package.json 位于仓库根目录（npm 生命周期钩子的 cwd 即包根）。 */
const PACKAGE_JSON = path.resolve(process.cwd(), 'package.json')

/**
 * 统一的失败出口：打印可读原因并以 1 退出。
 * 刻意不提供「跳过」开关（环境变量/参数），守卫一旦可被就地关掉就不再是守卫。
 * @param {string} reason 失败原因（面向人阅读，需说明怎么修）
 * @returns {never} 永不返回
 */
function fail(reason) {
  console.error(`${TAG} 失败：${reason}`)
  process.exit(1)
}

/**
 * 读取 package.json。解析失败直接按失败处理（读不到就无法证明守卫与 test 一致）。
 * @returns {any} package.json 解析后的对象
 */
function readPackageJson() {
  let raw
  try {
    raw = fs.readFileSync(PACKAGE_JSON, 'utf8')
  } catch (error) {
    fail(
      `读不到 ${PACKAGE_JSON}：${error instanceof Error ? error.message : String(error)}` +
        '（守卫必须读 package.json 确认 glob，无法确认就不能放行）'
    )
  }
  try {
    return JSON.parse(raw)
  } catch (error) {
    fail(`package.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * 按 shell 的引号规则把一条命令切成 token。
 * 只需要区分「引号内」与「引号外」，不做变量展开——test 脚本里出现 $VAR 时
 * token 仍会原样保留，后续会因为匹配数为 0 而报错，这是可接受的保守行为。
 * @param {string} command 命令行字符串
 * @returns {string[]} token 列表
 */
function tokenizeCommand(command) {
  const tokens = []
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g
  let match = pattern.exec(command)
  while (match !== null) {
    if (typeof match[1] === 'string') {
      tokens.push(match[1])
    } else if (typeof match[2] === 'string') {
      tokens.push(match[2])
    } else if (typeof match[3] === 'string') {
      tokens.push(match[3])
    }
    match = pattern.exec(command)
  }
  return tokens
}

/**
 * 从 scripts.test 中解析出交给 Node 展开的测试文件 glob。
 * 判定规则：命令行里含通配符（`*`）的 token 即为 glob，且必须恰好一个。
 * 不硬编码任何文件名或后缀，因此与「实际执行的 glob」天然同源。
 * @param {any} pkg package.json 对象
 * @returns {string} 测试文件 glob
 */
function resolveTestGlob(pkg) {
  const scripts = pkg && typeof pkg === 'object' ? pkg.scripts : undefined
  if (!scripts || typeof scripts !== 'object') {
    fail('package.json 里没有 scripts 字段，无法解析测试 glob')
  }
  const testScript = scripts.test
  if (typeof testScript !== 'string' || testScript.trim() === '') {
    fail('package.json 的 scripts.test 缺失或为空，npm test 无法执行')
  }

  const tokens = tokenizeCommand(testScript)
  const globTokens = tokens.filter((token) => token.includes('*'))

  if (globTokens.length === 0) {
    fail(
      `scripts.test 中找不到含通配符的测试文件参数（scripts.test = ${JSON.stringify(testScript)}）。` +
        '守卫不知道要枚举什么，按失败处理：请把测试 glob 改回单一 glob 形式。'
    )
  }
  if (globTokens.length > 1) {
    fail(
      `scripts.test 中有多个含通配符的参数（${globTokens.join(' , ')}），守卫无法确定哪一个是测试文件 glob。` +
        '请保持 scripts.test 里只有一个测试 glob，或同步修改本守卫。'
    )
  }
  return globTokens[0]
}

/** 手写递归遍历的根目录：glob 的第一段路径（例如 tests 目录）。 */
function resolveRoot(glob) {
  const slash = glob.indexOf('/')
  return slash === -1 ? '.' : glob.slice(0, slash)
}

/** 从 glob 尾部推导出的后缀（最后一个通配符之后的部分），供手写回退遍历使用。 */
function resolveSuffix(glob) {
  return glob.slice(glob.lastIndexOf('*') + 1)
}

/**
 * 回退实现：亲手递归遍历目录，收集后缀匹配的文件。
 * 仅在当前 Node 没有 fs.globSync（或它抛错）时使用，避免守卫在旧 Node 上直接崩。
 * @param {string} glob 测试文件 glob
 * @returns {string[]} 匹配到的文件路径（已排序）
 */
function listFilesByWalk(glob) {
  const suffix = resolveSuffix(glob)
  const root = path.resolve(process.cwd(), resolveRoot(glob))
  const results = []
  const walk = (dir) => {
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.isFile() && entry.name.endsWith(suffix)) {
        results.push(full)
      }
    }
  }
  walk(root)
  results.sort()
  return results
}

/**
 * 用与 Node 执行时相同的 glob 语义枚举一次测试文件。
 * 优先 fs.globSync（Node 22+，与 node --test 内部同一套 glob 语义），否则回退手写遍历。
 * @param {string} glob 测试文件 glob
 * @returns {{ files: string[], via: string }} 匹配文件列表与实际使用的枚举手段
 */
function listTestFiles(glob) {
  if (typeof fs.globSync === 'function') {
    try {
      return { files: fs.globSync(glob).slice().sort(), via: 'fs.globSync' }
    } catch (error) {
      console.error(
        `${TAG} fs.globSync 抛错，改用手写遍历：${error instanceof Error ? error.message : String(error)}`
      )
    }
  }
  return { files: listFilesByWalk(glob), via: 'manual walk' }
}

function main() {
  const pkg = readPackageJson()
  const glob = resolveTestGlob(pkg)
  const { files, via } = listTestFiles(glob)
  const matched = files.length

  console.log(`${TAG} glob      = ${glob}（来源：package.json scripts.test）`)
  console.log(`${TAG} enumerate = ${via}`)
  console.log(`${TAG} matched   = ${matched} files`)

  if (matched === 0) {
    fail(
      `glob ${glob} 一个测试文件都没匹配到。` +
        '`node --test` 在 0 匹配时退出码是 0（静默假绿），因此在 pretest 阶段直接拦下：' +
        '请检查 scripts.test 的 glob 与 tests 目录结构是否一致。'
    )
  }

  console.log(`${TAG} 守卫通过：matched=${matched} exit=0`)
  process.exit(0)
}

main()
