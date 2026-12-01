import assert from 'node:assert/strict'
import test from 'node:test'
import { AnswerCache } from '../src/main/answerCache.ts'
import type { ChatResult } from '../src/main/ai.ts'

const result: ChatResult = {
  text: '缓存回答',
  promptTokens: 1,
  completionTokens: 1,
  totalTokens: 2,
  estimated: false,
  finishReason: 'stop'
}

test('答案缓存按 key 命中，过期后失效', async () => {
  const cache = new AnswerCache(20, 2)
  const key = cache.key(['p', 'm', 's', 'u'])
  assert.equal(cache.get(key), null)
  cache.set(key, result)
  assert.equal(cache.get(key), result)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(cache.get(key), null)
})

test('答案缓存超过容量时淘汰最旧条目', () => {
  const cache = new AnswerCache(1000, 2)
  const a = cache.key(['a'])
  const b = cache.key(['b'])
  const c = cache.key(['c'])
  cache.set(a, result)
  cache.set(b, result)
  cache.set(c, result)
  assert.equal(cache.get(a), null)
  assert.equal(cache.get(b), result)
  assert.equal(cache.get(c), result)
})
