#!/usr/bin/env node
'use strict'

// 桌面 ↔ Web 的核心规则一致性检查：服务商地址、安全前缀。
// 不比较整套提示词结构（Web 仍是简化实现），但阻止最容易漂移的边界规则。
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const ROOT = path.join(__dirname, '..')
const snapshot = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared', 'model-data.json'), 'utf8'))
const appJs = fs.readFileSync(path.join(ROOT, 'annotation-web', 'app.js'), 'utf8')

const errors = []
const warnings = []

const providerRe = /\{\s*id:\s*'([^']+)'[^}]*?baseUrl:\s*'([^']*)'[^}]*?model:\s*'([^']*)'[^}]*?\}/g
const baseUrls = new Set(Object.values(snapshot.presets).map((preset) => preset.baseUrl))
let match
while ((match = providerRe.exec(appJs))) {
  const [, id, baseUrl] = match
  if (!baseUrl) continue
  if (!baseUrls.has(baseUrl)) errors.push(`Web 服务商 ${id} 的地址不在桌面预设里：${baseUrl}`)
}

const safety = appJs.match(/var safety = ('(?:[^'\\]|\\.)*')/)
if (!safety) {
  errors.push('无法从 annotation-web/app.js 提取 safety 前缀')
} else {
  const webSafety = vm.runInNewContext(safety[1])
  const desktopSafety = snapshot.promptConstants.SAFETY_PREFIX
  if (webSafety !== desktopSafety) {
    errors.push('Web SAFETY_PREFIX 与桌面不一致')
  }
}

if (errors.length > 0) {
  for (const error of errors) console.error(`错误：${error}`)
  process.exit(1)
}
for (const warning of warnings) console.warn(`警告：${warning}`)
console.log(`Web 规则校验通过：服务商地址与安全前缀一致${warnings.length ? `，警告 ${warnings.length} 条` : ''}`)
