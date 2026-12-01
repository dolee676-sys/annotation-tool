import assert from 'node:assert/strict'
import test from 'node:test'
import {
  matchesSelectedContext,
  normalizeForMatch
} from '../src/main/annotationContextLogic.ts'

test('上下文匹配忽略空白并支持双向包含', () => {
  assert.equal(normalizeForMatch('  a b\n c  '), 'abc')
  assert.equal(
    matchesSelectedContext('注意力机制', {
      selected: '这里讲的是 注意力 机制',
      text: '全文'
    }),
    true
  )
  assert.equal(
    matchesSelectedContext('注意力机制', {
      selected: '无关内容',
      text: '全文注意力机制前后文'
    }),
    false
  )
})

test('无 selected 时只在全文匹配且选中长度达到 6', () => {
  assert.equal(
    matchesSelectedContext('短词', { selected: '', text: '包含短词的全文' }),
    false
  )
  assert.equal(
    matchesSelectedContext('六个字以上的', { selected: '', text: '包含六个字以上的全文' }),
    true
  )
  assert.equal(matchesSelectedContext('  ', { selected: 'x', text: 'x' }), false)
})
