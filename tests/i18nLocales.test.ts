import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {
  isLocale,
  resolveAnswerLocale,
  resolveLocale,
  translate,
  type Locale
} from '../src/shared/i18n.ts'
import { errors as enErrors } from '../src/shared/locales/en-US/errors.ts'
import { history as enHistory } from '../src/shared/locales/en-US/history.ts'
import { panel as enPanel } from '../src/shared/locales/en-US/panel.ts'
import { programming as enProgramming } from '../src/shared/locales/en-US/programming.ts'
import { settings as enSettings } from '../src/shared/locales/en-US/settings.ts'
import { shell as enShell } from '../src/shared/locales/en-US/shell.ts'
import { usage as enUsage } from '../src/shared/locales/en-US/usage.ts'
import { errors as zhErrors } from '../src/shared/locales/zh-CN/errors.ts'
import { history as zhHistory } from '../src/shared/locales/zh-CN/history.ts'
import { panel as zhPanel } from '../src/shared/locales/zh-CN/panel.ts'
import { programming as zhProgramming } from '../src/shared/locales/zh-CN/programming.ts'
import { settings as zhSettings } from '../src/shared/locales/zh-CN/settings.ts'
import { shell as zhShell } from '../src/shared/locales/zh-CN/shell.ts'
import { usage as zhUsage } from '../src/shared/locales/zh-CN/usage.ts'

/** 领域拆分后的固定顺序；合并顺序与领域文件 export 名一一对应。 */
const DOMAINS = ['shell', 'settings', 'panel', 'errors', 'programming', 'history', 'usage'] as const
type Domain = (typeof DOMAINS)[number]

const ZH: Record<Domain, Record<string, string>> = {
  shell: zhShell,
  settings: zhSettings,
  panel: zhPanel,
  errors: zhErrors,
  programming: zhProgramming,
  history: zhHistory,
  usage: zhUsage
}

const EN: Record<Domain, Record<string, string>> = {
  shell: enShell,
  settings: enSettings,
  panel: enPanel,
  errors: enErrors,
  programming: enProgramming,
  history: enHistory,
  usage: enUsage
}

const TESTS_DIR = dirname(fileURLToPath(import.meta.url))
const LOCALES_ROOT = join(TESTS_DIR, '..', 'src', 'shared', 'locales')

/** 拆分前的「中文键 → 英文译文」单字典快照（528 键）。 */
const BASE = JSON.parse(
  readFileSync(join(TESTS_DIR, 'fixtures', 'i18n-baseline.json'), 'utf8')
) as Record<string, string>

/** 拆分基线之后新增的功能文案，旧键仍然必须逐字零回归。 */
const ADDED_KEYS = [
  '按应用自动切换模式',
  '开启后，编辑器（IntelliJ IDEA、PyCharm、VS Code、Cursor、VSCodium）自动使用编程模式，其他应用自动使用通用模式。'
]
const TOTAL_KEYS = Object.keys(BASE).length + ADDED_KEYS.length

/**
 * 还原单引号字符串字面量里的转义（领域文件只用到 \\ \' \n \r）。
 *
 * @param raw 不含两端引号的原始文本。
 * @returns 还原后的真实字符。
 */
function unescapeSingleQuoted(raw: string): string {
  return raw.replace(/\\(.)/g, (_all: string, ch: string) => {
    if (ch === 'n') return '\n'
    if (ch === 'r') return '\r'
    return ch
  })
}

/**
 * 直接读领域文件源码并抽出顶层键，用于静态查重。
 *
 * 模块导入会静默吞掉同文件内的重复键（后者覆盖前者），只看
 * `Object.keys()` 无法发现重复，所以必须回到源码文本计数。
 *
 * @param locale 语言目录名。
 * @param domain 领域文件名（不含 .ts）。
 * @returns 源码中按出现顺序排列的键。
 */
function sourceKeys(locale: Locale, domain: Domain): string[] {
  const text = readFileSync(join(LOCALES_ROOT, locale, `${domain}.ts`), 'utf8')
  const pattern = /^ {2}'((?:[^'\\]|\\.)*)':/
  const keys: string[] = []
  for (const line of text.split('\n')) {
    const match = pattern.exec(line)
    if (match) keys.push(unescapeSingleQuoted(match[1]))
  }
  return keys
}

/**
 * 按领域文件顺序合并成一张扁平字典，顺带收集跨文件重复键。
 *
 * @param tables 各领域字典。
 * @returns 合并后的字典与重复键清单。
 */
function merge(
  tables: Record<Domain, Record<string, string>>
): { merged: Record<string, string>; duplicates: string[] } {
  const merged: Record<string, string> = {}
  const duplicates: string[] = []
  for (const domain of DOMAINS) {
    for (const [key, value] of Object.entries(tables[domain])) {
      if (Object.prototype.hasOwnProperty.call(merged, key)) duplicates.push(`${domain}:${key}`)
      merged[key] = value
    }
  }
  return { merged, duplicates }
}

/** 测试侧独立的占位符渲染器（拆分前的插值语义：{name} 形式，缺参原样保留）。 */
function render(template: string, params: Record<string, string | number>): string {
  let out = template
  for (const [name, value] of Object.entries(params)) {
    out = out.split(`{${name}}`).join(String(value))
  }
  return out
}

/** 抽出一段文案里出现的全部占位符名。 */
function placeholders(template: string): string[] {
  const names: string[] = []
  for (const match of template.matchAll(/\{(\w+)\}/g)) names.push(match[1])
  return names
}

test('领域拆分：中英各 7 个领域文件，键集合与顺序一一对应', () => {
  for (const domain of DOMAINS) {
    const zhKeys = sourceKeys('zh-CN', domain)
    const enKeys = sourceKeys('en-US', domain)
    assert.ok(zhKeys.length > 0, `zh-CN/${domain}.ts 应有键`)
    assert.deepEqual(enKeys, zhKeys, `en-US/${domain}.ts 的键与 zh-CN 必须完全一致`)
    // 模块导出与源码文本一致，说明没有「写了但被同文件重复键吃掉」的条目。
    assert.deepEqual(Object.keys(ZH[domain]), zhKeys, `zh-CN/${domain}.ts 导出与源码不一致`)
    assert.deepEqual(Object.keys(EN[domain]), enKeys, `en-US/${domain}.ts 导出与源码不一致`)
  }
})

test(`无重复键：领域文件内不重复、跨文件不重复，合并后共 ${TOTAL_KEYS} 键`, () => {
  for (const locale of ['zh-CN', 'en-US'] as Locale[]) {
    const seen = new Set<string>()
    let total = 0
    for (const domain of DOMAINS) {
      const fromSource = sourceKeys(locale, domain)
      const table = locale === 'zh-CN' ? ZH[domain] : EN[domain]
      assert.equal(
        new Set(fromSource).size,
        fromSource.length,
        `${locale}/${domain}.ts 内存在重复键`
      )
      assert.equal(
        Object.keys(table).length,
        fromSource.length,
        `${locale}/${domain}.ts 存在重复键（导入后被后写覆盖）`
      )
      for (const key of fromSource) {
        assert.equal(seen.has(key), false, `${locale} 跨领域重复键：${key}`)
        seen.add(key)
      }
      total += fromSource.length
    }
    assert.equal(total, TOTAL_KEYS, `${locale} 合并后键总数应为基线 + 新增文案`)
  }

  assert.deepEqual(merge(EN).duplicates, [])
  assert.deepEqual(merge(ZH).duplicates, [])
})

test(`文案零回归：${Object.keys(BASE).length} 个既有键全部存在，英文译文逐字未变，中文值恒等于键`, () => {
  assert.equal(Object.keys(BASE).length, 528, '拆分前的基线应为 528 个键')

  const en = merge(EN).merged
  const zh = merge(ZH).merged

  assert.equal(Object.keys(en).length, TOTAL_KEYS)
  assert.equal(Object.keys(zh).length, TOTAL_KEYS)
  // 既有基线必须逐字保留；新增键只允许出现在 ADDED_KEYS 里。
  for (const [key, value] of Object.entries(BASE)) {
    assert.equal(en[key], value, `英文译文被改动：${key}`)
  }
  const expected = [...Object.keys(BASE), ...ADDED_KEYS].sort()
  assert.deepEqual(Object.keys(en).sort(), expected)
  assert.deepEqual(Object.keys(zh).sort(), expected)

  for (const [key, value] of Object.entries(zh)) {
    assert.equal(value, key, `zh-CN 值必须逐字等于键：${key}`)
  }
})

test('translate 取值不变：中文回退原文、英文取译文、未知键原样返回', () => {
  for (const [key, enValue] of Object.entries(BASE)) {
    assert.equal(translate('zh-CN', key), key)
    assert.equal(translate('en-US', key), enValue)
  }
  assert.equal(translate('en-US', '__i18n-missing-key__'), '__i18n-missing-key__')
  assert.equal(translate('zh-CN', '__i18n-missing-key__'), '__i18n-missing-key__')
})

test('translate 插值不变：所有带占位符的键与拆分前渲染结果一致', () => {
  let checked = 0
  for (const [key, enValue] of Object.entries(BASE)) {
    const names = [...new Set([...placeholders(key), ...placeholders(enValue)])]
    if (names.length === 0) continue
    const params: Record<string, string> = {}
    for (const name of names) params[name] = `v-${name}`
    assert.equal(translate('zh-CN', key, params), render(key, params), `zh-CN 插值不一致：${key}`)
    assert.equal(translate('en-US', key, params), render(enValue, params), `en-US 插值不一致：${key}`)
    checked += 1
  }
  assert.ok(checked >= 60, `带占位符的键应覆盖全部样本，实际 ${checked}`)
})

test('translate 插值细节：多占位符、换行、缺参与数字参数', () => {
  assert.equal(translate('zh-CN', '来自 {name}', { name: 'DeepSeek' }), '来自 DeepSeek')
  assert.equal(translate('en-US', '来自 {name}', { name: 'DeepSeek' }), 'From DeepSeek')
  assert.equal(translate('en-US', '{count} 条记录', { count: 12 }), '12 records')
  assert.equal(translate('zh-CN', '{count} 条记录', { count: 12 }), '12 条记录')
  assert.equal(
    translate('en-US', '连接正常，发现 {count} 个模型。', { count: 4 }),
    'Connected. Found 4 models.'
  )
  assert.equal(translate('en-US', '第 {done}/{total} 批', { done: 2, total: 5 }), 'Batch 2/5')
  assert.equal(
    translate('en-US', '问：{question}\n答：{answer}', { question: 'Q1', answer: 'A1' }),
    'Q: Q1\nA: A1'
  )
  assert.equal(
    translate('en-US', '正在下载 v{version}（{percent}%）。', { version: '0.1.50', percent: 42 }),
    'Downloading v0.1.50 (42%).'
  )
  // 缺参：占位符原样保留（拆分前行为）。
  assert.equal(translate('en-US', '{count} 条记录', {}), '{count} records')
  assert.equal(translate('en-US', '{count} 条记录', { other: 1 }), '{count} records')
  assert.equal(translate('zh-CN', '来自 {name}'), '来自 {name}')
})

test('语言判定 API 不变：isLocale / resolveLocale / resolveAnswerLocale', () => {
  assert.equal(isLocale('zh-CN'), true)
  assert.equal(isLocale('en-US'), true)
  assert.equal(isLocale('en'), false)
  assert.equal(isLocale(undefined), false)

  assert.equal(resolveLocale('zh-CN', 'en-US'), 'zh-CN')
  assert.equal(resolveLocale('en-US', 'zh-CN'), 'en-US')
  assert.equal(resolveLocale('system', 'en-US'), 'en-US')
  assert.equal(resolveLocale('system', 'en_GB'), 'en-US')
  assert.equal(resolveLocale('system', 'zh-CN'), 'zh-CN')
  assert.equal(resolveLocale('system'), 'zh-CN')

  assert.equal(resolveAnswerLocale('auto', 'en-US'), 'en-US')
  assert.equal(resolveAnswerLocale('zh-CN', 'en-US'), 'zh-CN')
  assert.equal(resolveAnswerLocale('en-US', 'zh-CN'), 'en-US')
})
