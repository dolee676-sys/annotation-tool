#!/usr/bin/env node
'use strict'

// 集成覆盖率：运行安装版 --selftest（离屏），用 V8 覆盖率统计主 bundle。
// 与单元测试的源码覆盖率互补，证明真实 Electron 主流程被走过。
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const v8ToIstanbul = require('v8-to-istanbul')
const { createCoverageMap } = require('istanbul-lib-coverage')

const ROOT = path.join(__dirname, '..')
const exe = process.env.ZHUJIE_EXE || 'D:\\Apps\\zhujie\\注解.exe'
const bundle = path.join(ROOT, 'out', 'main', 'index.js')
if (!fs.existsSync(exe)) {
  console.error(`找不到安装版：${exe}`)
  process.exit(2)
}
if (!fs.existsSync(bundle)) {
  console.error('找不到 out/main/index.js，先运行 npm run build')
  process.exit(2)
}

const covDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhujie-v8cov-'))
const child = spawn(exe, ['--selftest'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: false,
  env: {
    ...process.env,
    NODE_V8_COVERAGE: covDir,
    ZHUJIE_SELFTEST_OFFSCREEN: '1'
  }
})
let output = ''
child.stdout.on('data', (chunk) => (output += chunk))
child.stderr.on('data', (chunk) => (output += chunk))
const timeout = setTimeout(() => child.kill(), 10 * 60 * 1000)

child.on('close', async (code) => {
  clearTimeout(timeout)
  try {
    if (code !== 0 || !output.includes('SELFTEST_OK')) {
      throw new Error(`集成自测失败，退出码=${code}`)
    }
    const files = fs.readdirSync(covDir).filter((name) => name.endsWith('.json'))
    if (files.length === 0) throw new Error('没有生成 V8 覆盖率文件')
    const source = fs.readFileSync(bundle, 'utf8')
    const Ctor = v8ToIstanbul.default || v8ToIstanbul
    const converter = new Ctor(bundle, 0, { source })
    await converter.load()
    let applied = false
    for (const file of files) {
      const data = JSON.parse(fs.readFileSync(path.join(covDir, file), 'utf8'))
      const entry = data.result.find((item) => item.url.includes('/out/main/index.js'))
      if (!entry) continue
      converter.applyCoverage(entry.functions)
      applied = true
    }
    if (!applied) throw new Error('覆盖率文件里没有主 bundle')
    const summary = createCoverageMap(converter.toIstanbul()).getCoverageSummary()
    const metrics = {
      lines: summary.lines.pct,
      functions: summary.functions.pct,
      branches: summary.branches.pct
    }
    console.log(`集成覆盖率：lines ${metrics.lines.toFixed(1)} / functions ${metrics.functions.toFixed(1)} / branches ${metrics.branches.toFixed(1)}`)
    fs.rmSync(covDir, { recursive: true, force: true })
    if (metrics.lines < 60 || metrics.functions < 60 || metrics.branches < 50) {
      console.error('集成覆盖率低于门槛（60/60/50）')
      process.exit(1)
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
})
