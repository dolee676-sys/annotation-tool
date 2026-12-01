import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAnnotateMessages, buildAskMessages } from '../src/main/annotationMessages.ts'

const base = {
  text: '选中的文字',
  context: '上下文内容',
  depth: 'standard' as const,
  contextChars: 500,
  prompt: '自定义注解提示词',
  customPrompt: '',
  locale: 'zh-CN' as const,
  projectBlock: '【项目资料】关键代码'
}

test('普通注解消息把项目块放在用户消息前，并使用默认系统提示词', () => {
  const result = buildAnnotateMessages(base)
  assert.match(result.system, /选中的文字|注解/)
  assert.match(result.user, /^【项目资料】/)
  assert.match(result.user, /选中的文字/)
  assert.match(result.user, /上下文内容/)
})

test('自定义注解提示词只走自定义消息构建', () => {
  const result = buildAnnotateMessages({ ...base, customPrompt: '  我的编程提示词  ' })
  assert.match(result.system, /我的编程提示词/)
  assert.match(result.user, /选中的文字/)
  assert.doesNotMatch(result.user, /自定义注解提示词/)
})

test('提问消息带问题中心守卫、最近四轮并保留项目块', () => {
  const turns = Array.from({ length: 6 }, (_, index) => ({
    id: String(index),
    question: `问题${index + 1}`,
    answer: `回答${index + 1}`,
    providerName: 'P',
    model: 'm',
    totalTokens: 0,
    cost: 0
  }))
  const result = buildAskMessages({
    ...base,
    question: '这次的问题',
    turns
  })
  assert.match(result.system, /用户的问题是主角|不要套用注解模板/)
  assert.match(result.user, /^【项目资料】/)
  assert.match(result.user, /这次的问题/)
  assert.match(result.user, /问题3/)
  assert.match(result.user, /问题6/)
  assert.doesNotMatch(result.user, /问题1|问题2/)
})

test('自定义提问提示词追加问题中心守卫且无项目块时保持纯消息', () => {
  const result = buildAskMessages({
    ...base,
    projectBlock: '',
    customPrompt: '编程模式提示词',
    question: '为什么报错',
    turns: []
  })
  assert.match(result.system, /编程模式提示词/)
  assert.match(result.system, /问题为中心/)
  assert.match(result.user, /为什么报错/)
  assert.doesNotMatch(result.user, /^【项目资料】/)
})
