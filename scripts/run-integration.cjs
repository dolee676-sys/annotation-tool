#!/usr/bin/env node
'use strict'

// Electron 端到端自测：调用安装版 --selftest，验证真实面板/IPC/编译/收藏链路。
// 会创建可见窗口，建议在没人使用电脑时运行；CI 可用无头桌面。
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const exe = process.env.ZHUJIE_EXE || 'D:\\Apps\\zhujie\\注解.exe'
if (!fs.existsSync(exe)) {
  console.error(`找不到安装版：${exe}。先安装或设置 ZHUJIE_EXE。`)
  process.exit(2)
}

const outFile = path.join(os.tmpdir(), `zhujie-integration-${Date.now()}.log`)
const stream = fs.createWriteStream(outFile)
let output = ''
const child = spawn(exe, ['--selftest'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: false,
  env: { ...process.env, ZHUJIE_SELFTEST_OFFSCREEN: '1' }
})
const collect = (chunk) => {
  output += chunk.toString('utf8')
  stream.write(chunk)
}
child.stdout.on('data', collect)
child.stderr.on('data', collect)

const timeout = setTimeout(() => {
  console.error('集成自测超时（10 分钟），强制结束。')
  child.kill()
}, 10 * 60 * 1000)

child.on('close', (code) => {
  clearTimeout(timeout)
  stream.end()
  const ok = code === 0 && output.includes('SELFTEST_OK')
  console.log(`日志：${outFile}`)
  console.log(output.split(/\r?\n/).slice(-20).join('\n'))
  if (!ok) {
    console.error(`集成自测失败，退出码=${code}`)
    process.exit(1)
  }
  console.log('集成自测通过：SELFTEST_OK')
})
