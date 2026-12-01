import assert from 'node:assert/strict'
import test from 'node:test'
import { createCloudGate } from '../src/main/projectConfirmCore.ts'
import type { StoredProvider } from '../src/main/settings.ts'

const provider = (overrides: Partial<StoredProvider> = {}): StoredProvider => ({
  id: 'p',
  name: 'P',
  kind: 'openai',
  baseUrl: 'https://api.example.com',
  models: [],
  builtin: false,
  priceIn: 0,
  priceOut: 0,
  ...overrides
})

test('本机服务无需确认，云端服务确认后同一地址只问一次', async () => {
  const prompts: Array<{ name: string; baseUrl: string }> = []
  let accept = true
  const gate = createCloudGate(async (input) => {
    prompts.push({ name: input.name, baseUrl: input.baseUrl })
    return accept
  })
  const mt = (key: string) => key

  assert.equal(await gate(undefined, mt), true)
  assert.equal(await gate(provider({ baseUrl: 'http://127.0.0.1:11434' }), mt), true)
  assert.equal(prompts.length, 0)

  accept = false
  assert.equal(await gate(provider(), mt), false)
  assert.equal(prompts.length, 1)

  accept = true
  assert.equal(await gate(provider(), mt), true)
  assert.equal(await gate(provider(), mt), true)
  assert.equal(prompts.length, 2)

  assert.equal(await gate(provider({ id: 'other', baseUrl: 'https://other.example.com' }), mt), true)
  assert.equal(prompts.length, 3)
  assert.deepEqual(prompts[2], { name: 'P', baseUrl: 'https://other.example.com' })
})
