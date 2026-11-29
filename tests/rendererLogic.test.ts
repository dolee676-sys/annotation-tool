import assert from 'node:assert/strict'
import test from 'node:test'
import {
  fmtNum,
  historyThreadKey,
  multiplierSuffix,
  multiplierTone,
  normalizeAppName,
  promptForLocale,
  readableError,
  relativeTime
} from '../src/renderer/src/logic/format.ts'
import { DEFAULT_PROMPT, DEFAULT_PROMPT_EN } from '../src/shared/types.ts'
import type { HistoryRecord } from '../src/shared/types.ts'
import { setI18nLocale } from '../src/renderer/src/i18n.ts'
import { insertCardAt, shouldReplaceLastCard } from '../src/renderer/src/logic/followUp.ts'
import {
  fmtNum as displayFmtNum,
  fmtTime,
  multiplierSuffix as displayMultiplierSuffix,
  relativeTime as displayRelativeTime
} from '../src/renderer/src/logic/display.ts'

const echoT = (key: string, params?: Record<string, string | number>): string =>
  params ? `${key}:${JSON.stringify(params)}` : key

test('readableError 去掉 IPC 远程方法前缀', () => {
  assert.equal(
    readableError(new Error("Error invoking remote method 'provider:test': Error: 401 unauthorized")),
    '401 unauthorized'
  )
  assert.equal(readableError(new Error('普通错误')), '普通错误')
  assert.equal(readableError('字符串错误'), '字符串错误')
})

test('normalizeAppName 去空白、转小写、去 .exe', () => {
  assert.equal(normalizeAppName('  IDEA64.EXE '), 'idea64')
  assert.equal(normalizeAppName('Chrome'), 'chrome')
})

test('promptForLocale 只互换默认提示词，自定义原样保留', () => {
  assert.equal(promptForLocale(DEFAULT_PROMPT, 'en-US'), DEFAULT_PROMPT_EN)
  assert.equal(promptForLocale(DEFAULT_PROMPT_EN, 'zh-CN'), DEFAULT_PROMPT)
  assert.equal(promptForLocale('  我自己写的提示词  ', 'en-US'), '  我自己写的提示词  ')
  assert.equal(promptForLocale(DEFAULT_PROMPT, 'zh-CN'), DEFAULT_PROMPT)
})

test('historyThreadKey 有会话 ID 用 ID，否则用程序+选中文字', () => {
  const base = { programName: 'idea64.exe', text: 'borrowBook' } as HistoryRecord
  assert.equal(historyThreadKey({ ...base, conversationId: 'c1' }), 'c1')
  const key = historyThreadKey(base)
  assert.ok(key.startsWith('idea64.exe'))
  assert.ok(key.endsWith('borrowBook'))
  assert.ok(key.includes(String.fromCharCode(0)))
})

test('relativeTime 分钟/小时/天边界', () => {
  const now = 1_700_000_000_000
  assert.equal(relativeTime(now - 30_000, echoT, now), '刚刚')
  assert.equal(relativeTime(now - 5 * 60_000, echoT, now), '{count} 分钟前:{"count":5}')
  assert.equal(relativeTime(now - 3 * 3_600_000, echoT, now), '{count} 小时前:{"count":3}')
  assert.equal(relativeTime(now - 50 * 3_600_000, echoT, now), '{count} 天前:{"count":2}')
})

test('multiplierTone 与 multiplierSuffix 档位边界', () => {
  assert.equal(multiplierTone(null), 'unknown')
  assert.equal(multiplierTone(0), 'free')
  assert.equal(multiplierTone(0.49), 'low')
  assert.equal(multiplierTone(0.5), 'mid')
  assert.equal(multiplierTone(2), 'mid')
  assert.equal(multiplierTone(2.1), 'high')
  assert.equal(multiplierSuffix(null, echoT), '')
  assert.equal(multiplierSuffix(0, echoT), '（免费）')
  assert.match(multiplierSuffix(1, echoT), /^（.+）$/)
})

test('fmtNum 按 locale 格式化', () => {
  assert.equal(fmtNum(1234567, 'en-US'), '1,234,567')
})

test('展示格式化函数跟随当前界面语言', () => {
  setI18nLocale('zh-CN')
  assert.equal(displayFmtNum(1234567), '1,234,567')
  const timestamp = new Date(2026, 0, 2, 3, 4).getTime()
  assert.equal(fmtTime(timestamp), '01/02 03:04')
  assert.equal(displayMultiplierSuffix(0), '（免费）')
  assert.equal(displayRelativeTime(Date.now() - 30_000), '刚刚')
  setI18nLocale('en-US')
  assert.equal(displayFmtNum(1234567), '1,234,567')
  assert.equal(fmtTime(timestamp), '01/02, 03:04 AM')
  assert.equal(displayMultiplierSuffix(0), ' (free)')
  assert.equal(displayRelativeTime(Date.now() - 30_000), 'Just now')
  setI18nLocale('zh-CN')
})
test('只有最后一张错误卡重试才原地替换，避免覆盖最后的问答', () => {
  const cards = [{ id: 1 }, { id: 2 }, { id: 3 }]
  assert.equal(shouldReplaceLastCard(cards, 3), true)
  assert.equal(shouldReplaceLastCard(cards, 1), false)
  assert.equal(shouldReplaceLastCard(cards, 2), false)
  assert.equal(shouldReplaceLastCard([], 1), false)
})

test('重试被拒时旧卡按原位置放回，越界则追加', () => {
  const cards = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  assert.deepEqual(insertCardAt(cards, 1, { id: 'x' }), [
    { id: 'a' },
    { id: 'x' },
    { id: 'b' },
    { id: 'c' }
  ])
  assert.deepEqual(insertCardAt(cards, 99, { id: 'y' }).map((c) => c.id), ['a', 'b', 'c', 'y'])
  assert.deepEqual(insertCardAt([], 0, { id: 'z' }), [{ id: 'z' }])
})
