import assert from 'node:assert/strict'
import test from 'node:test'
import { buildModelOptions } from '../src/main/modelOptions.ts'
import type { ProviderView } from '../src/shared/types.ts'
import type { StoredProvider } from '../src/main/settings.ts'

const local: ProviderView = {
  id: 'ollama',
  name: 'Ollama',
  kind: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  models: ['llama3'],
  hasKey: false,
  builtin: true,
  presetId: 'ollama',
  priceIn: 0,
  priceOut: 0
}

const cloudKeyless: ProviderView = {
  id: 'deepseek',
  name: 'DeepSeek',
  kind: 'openai',
  baseUrl: 'https://api.deepseek.com/v1',
  models: ['deepseek-flash'],
  hasKey: false,
  builtin: true,
  presetId: 'deepseek',
  priceIn: 2,
  priceOut: 8
}

const cloud: ProviderView = { ...cloudKeyless, hasKey: true }

test('模型选项包含本机服务与已配置 Key 的云端服务', () => {
  const options = buildModelOptions([local, cloudKeyless, cloud], undefined, 'deepseek', 'deepseek-flash')
  assert.deepEqual(
    options.map((option) => `${option.providerId}:${option.model}`),
    ['ollama:llama3', 'deepseek:deepseek-flash']
  )
  const localOption = options[0]
  assert.equal(localOption.free, true)
  assert.equal(localOption.multiplier, 0)
  const cloudOption = options[1]
  assert.equal(cloudOption.free, false)
  assert.equal(cloudOption.multiplier, 1)
})

test('当前模型不在列表时补到最前面，避免面板选中项丢失', () => {
  const current = {
    id: 'custom',
    name: '自定义',
    kind: 'openai',
    baseUrl: 'https://example.com/v1',
    models: [],
    builtin: false,
    priceIn: 1,
    priceOut: 2
  } as StoredProvider
  const options = buildModelOptions([local], current, 'custom', 'custom-model')
  assert.equal(options[0].providerId, 'custom')
  assert.equal(options[0].model, 'custom-model')
  assert.equal(options.length, 2)
})

test('没有当前模型或模型重复时不额外插入', () => {
  assert.equal(buildModelOptions([local], undefined, 'ollama', '').length, 1)
  assert.equal(buildModelOptions([local], undefined, 'ollama', 'llama3').length, 1)
})
