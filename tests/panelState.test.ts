import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPanelReset,
  contextForDepth,
  isAnswerDepth,
  isDomainMode,
  planModelSwitch,
  resetAnnotationTurns
} from '../src/main/panelState.ts'

test('面板 reset 载荷带齐检查开关与替换标志', () => {
  const source = {
    mode: 'ask',
    providerId: 'p',
    model: 'm',
    depth: 'standard',
    domain: 'programming',
    lightCheck: true
  } as const
  const payload = buildPanelReset(
    source,
    '服务商',
    { fullProjectDiagnosis: true, localOnly: false },
    true,
    '问题',
    ['a.java'],
    true
  )
  assert.deepEqual(payload, {
    mode: 'ask',
    followUp: true,
    replaceLast: true,
    question: '问题',
    files: ['a.java'],
    providerId: 'p',
    providerName: '服务商',
    model: 'm',
    depth: 'standard',
    domain: 'programming',
    fullProjectDiagnosis: true,
    lightCheck: true,
    localOnly: false
  })
})

test('上下文裁剪：围绕选中位置截取，已删除的增强档不再特殊处理', () => {
  const full = `${'x'.repeat(100)}TARGET${'y'.repeat(100)}`
  const removed = contextForDepth(full, 'TARGET', 'deep', 20)
  assert.ok(removed.includes('TARGET'))
  assert.ok(removed.length < full.length)
  const brief = contextForDepth(full, 'TARGET', 'standard', 10)
  assert.ok(brief.includes('TARGET'))
  assert.ok(brief.length < full.length)
  assert.equal(contextForDepth('short', '', 'standard', 10), 'short')
})

test('深度与领域类型守卫拒绝未知值', () => {
  assert.equal(isAnswerDepth('brief'), true)
  assert.equal(isAnswerDepth('standard'), true)
  assert.equal(isAnswerDepth('deep'), false)
  assert.equal(isAnswerDepth('huge'), false)
  assert.equal(isDomainMode('general'), true)
  assert.equal(isDomainMode('programming'), true)
  assert.equal(isDomainMode('other'), false)
})

test('切换模型：诊断中拒绝，追问过重跑最后一问，否则重做注解', () => {
  assert.equal(planModelSwitch(null), 'blocked')
  assert.equal(planModelSwitch({ diagnosing: true, lastQuestion: '问' }), 'blocked')
  assert.equal(planModelSwitch({ diagnosing: false }), 'reannotate')
  assert.equal(planModelSwitch({ diagnosing: false, lastQuestion: '问' }), 'rerun')
})

test('重新注解会同步清掉最后问题与附件，避免留下孤立追问', () => {
  const a = {
    turns: [{ id: '1', answer: '答案', providerName: 'p', model: 'm', totalTokens: 1, cost: 0 }],
    lastQuestion: '问',
    lastAttachments: ['a.java']
  }
  resetAnnotationTurns(a)
  assert.deepEqual(a.turns, [])
  assert.equal(a.lastQuestion, undefined)
  assert.deepEqual(a.lastAttachments, [])
  assert.equal(planModelSwitch({ diagnosing: false, lastQuestion: a.lastQuestion }), 'reannotate')
})
