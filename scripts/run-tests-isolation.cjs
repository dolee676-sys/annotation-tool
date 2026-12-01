#!/usr/bin/env node
/**
 * test:isolation —— 用「单进程、关闭 per-file 隔离」的方式跑全量单元测试。
 *
 * 这条命令的价值：默认的 `node --test` 每个测试文件一个子进程，模块级状态天然隔离，
 * 所以「跨用例状态依赖」这类问题在默认模式下永远是绿的（假绿）。一旦有人引入了
 * 跨用例/跨文件的隐式状态依赖（例如模块级单例没清理），单进程模式会立刻变红，
 * 而默认隔离模式仍然通过。因此把这条命令做成门禁，用来证明「测试不依赖执行顺序与隔离」。
 *
 * 行为约定：
 * - 这条门禁的全部价值就建立在「关闭 per-file 隔离」这一件事上：默认隔离模式下
 *   模块级状态天然隔离，跨用例/跨文件的隐式状态依赖永远不会暴露，绿是没有信息量的假绿。
 *   因此当前 Node 不支持 --experimental-test-isolation=none 时，门禁根本不可能成立，
 *   必须打印原因后 exit 1，且不 spawn 子进程——绝不「降级跑默认隔离但 exit 0」
 *   （那等于把假门禁接进 CI，正是本脚本要反对的东西，不能自己犯）。
 * - 测试文件用递归 glob（tests 目录下任意层级的 *.test.ts 都算）匹配：
 *   ① 先用同一个 glob 在前置阶段枚举一次，匹配数为 0 直接按失败退出——
 *      0 匹配时 `node --test` 的退出码是 0，会让门禁「绿灯通过但什么都没证明」，
 *      这与我们反对把假门禁接进 CI 的理由是同一个，不能自己犯；
 *   ② 守卫通过后再把这个 glob 原样交给 Node 展开，不自己拼文件清单去跑，
 *      避免新增（或挪进子目录的）测试文件被漏跑。
 *   注意：不要在这段块注释里写出 glob 的完整字面量——连续的两个星号紧接斜杠
 *   会提前闭合块注释，导致整个脚本语法错误（本项目实际踩过）。
 * - 透传子进程退出码。
 */
'use strict'

const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

/**
 * 交给 Node 自己展开的测试文件 glob（字符串原样传递，不经过 shell）。
 * 用 `**` 递归匹配子目录：`tests/*.test.ts` 不匹配 tests/unit/ 这类子目录，
 * 将来把测试挪进子目录会让门禁静默漏跑——门禁漏跑比没有门禁更危险。
 */
const TEST_GLOB = 'tests/**/*.test.ts'

/** 从 glob 尾部推导出的后缀（取最后一个星号之后的部分），供手写回退遍历使用。 */
const TEST_SUFFIX = TEST_GLOB.slice(TEST_GLOB.lastIndexOf('*') + 1)

/** 手写递归遍历的根目录（glob 的第一段路径，例如 tests）。 */
const TEST_ROOT = TEST_GLOB.slice(0, TEST_GLOB.indexOf('/')) || 'tests'

/**
 * 回退实现：亲手递归遍历目录，收集后缀匹配的测试文件。
 * 仅在当前 Node 没有 fs.globSync（或它抛错）时使用。
 * @returns {string[]} 匹配到的文件路径（已排序）
 */
function listTestFilesByWalk() {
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
      } else if (entry.isFile() && entry.name.endsWith(TEST_SUFFIX)) {
        results.push(full)
      }
    }
  }
  walk(path.resolve(process.cwd(), TEST_ROOT))
  results.sort()
  return results
}

/**
 * 用与 Node 实际执行时相同的 glob 语义枚举一次测试文件，作为 0 匹配守卫。
 * 优先用 fs.globSync（Node 22+），拿不到就退回手写遍历。
 * @returns {{ files: string[], via: string }} 匹配文件列表与实际使用的枚举手段
 */
function listTestFiles() {
  if (typeof fs.globSync === 'function') {
    try {
      const files = fs.globSync(TEST_GLOB)
      return { files: files.slice().sort(), via: 'fs.globSync' }
    } catch (error) {
      console.error(
        `[test:isolation] fs.globSync 抛错，改用手写遍历：${error instanceof Error ? error.message : String(error)}`
      )
    }
  }
  return { files: listTestFilesByWalk(), via: `manual walk (${TEST_ROOT})` }
}

/**
 * 探测当前 Node 是否支持 --experimental-test-isolation（Node 22+ 才有）。
 * 必须要求探测本身成功（status === 0），否则连 `--help` 都没跑通，
 * 拿到的输出不足以证明任何事，按「不支持」处理（调用方据此 exit 1）。
 * @param {string} nodeBin 当前进程的 node 可执行文件路径
 * @returns {boolean} 支持返回 true
 */
function supportsNoIsolation(nodeBin) {
  const probe = spawnSync(nodeBin, ['--help'], { encoding: 'utf8' })
  if (probe.error) return false
  if (probe.status !== 0) return false
  if (typeof probe.stdout !== 'string') return false
  const help = `${probe.stdout}${probe.stderr ?? ''}`
  return help.includes('test-isolation')
}

function main() {
  const nodeBin = process.execPath

  // ① 0 匹配守卫：必须在 spawn 之前。`node --test` 对「没有任何匹配文件」返回 0，
  //    不先拦下来，这条门禁就会变成「绿但什么都没证明」的假门禁。
  const { files, via } = listTestFiles()
  const matched = files.length
  console.log(`[test:isolation] glob      = ${TEST_GLOB}`)
  console.log(`[test:isolation] enumerate = ${via}`)
  console.log(`[test:isolation] matched  = ${matched} files`)
  if (matched === 0) {
    console.error(
      `[test:isolation] 没有匹配到任何测试文件，门禁无法证明任何东西，按失败处理：${TEST_GLOB}`
    )
    // 与 flag-missing 分支保持一致的机读行：任何一条失败路径都有且只有一条 SUMMARY，
    // 便于 CI/回归脚本只 grep 这一行就能判定结果，不必再猜失败原因。
    console.log(`[test:isolation] SUMMARY mode=enumeration(glob matched 0) matched=0 exit=1`)
    process.exit(1)
  }

  // ② 探测 flag 支持情况。不支持就立刻失败：门禁的前提不成立，跑出来的绿没有意义。
  if (!supportsNoIsolation(nodeBin)) {
    console.error(
      `[test:isolation] 当前 Node \`${process.version}\` 不支持 --experimental-test-isolation=none，` +
        '这条门禁无法成立，按失败处理（不降级、不 spawn 子进程）。'
    )
    console.error(
      '[test:isolation] 请升级到支持该 flag 的 Node（本项目基线为 Node 22+），或显式从 CI 摘掉这一步并说明原因。'
    )
    console.log(
      `[test:isolation] SUMMARY mode=unsupported(flag missing) matched=${matched} exit=1`
    )
    process.exit(1)
  }

  const args = ['--experimental-test-isolation=none', '--test', TEST_GLOB]
  const mode = 'no-isolation (--experimental-test-isolation=none)'

  console.log(`[test:isolation] node      = ${nodeBin}`)
  console.log(`[test:isolation] node ver  = ${process.version}`)
  console.log(`[test:isolation] cwd       = ${process.cwd()}`)
  console.log(`[test:isolation] mode      = ${mode}`)
  console.log(`[test:isolation] command   = ${nodeBin} ${args.join(' ')}`)

  // ③ 执行。glob 原样交给 Node 展开，避免自己拼清单漏文件。
  const result = spawnSync(nodeBin, args, { stdio: 'inherit', cwd: process.cwd() })
  if (result.error) {
    console.error(`[test:isolation] 启动子进程失败: ${result.error.message}`)
    process.exit(1)
  }
  if (result.signal) {
    console.error(`[test:isolation] 子进程被信号终止: ${result.signal}`)
  }

  const exitCode = typeof result.status === 'number' ? result.status : 1
  console.log(`[test:isolation] SUMMARY mode=${mode} matched=${matched} exit=${exitCode}`)
  process.exit(exitCode)
}

main()
