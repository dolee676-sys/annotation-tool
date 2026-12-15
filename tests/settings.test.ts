import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { SettingsStore } from '../src/main/settings.ts'
import {
  applySettingsPatch,
  createDefaultSettingsView,
  normalizeSettings,
  settingDefinitions
} from '../src/shared/settingsSchema.ts'

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'zhujie-settings-test-'))
}

const codec = {
  encrypt: (key: string) => `test:${Buffer.from(key, 'utf8').toString('base64')}`,
  decrypt: (value: string) =>
    value.startsWith('test:') ? Buffer.from(value.slice(5), 'base64').toString('utf8') : ''
}

test('设置视图、服务商增删改与检测应用维护', () => {
  const dir = tempDir()
  try {
    const store = new SettingsStore(dir, codec)
    const view = store.getView()
    assert.equal('providers' in view, false)
    assert.ok(store.getProvidersView().length > 0)

    const created = store.saveProvider({
      name: '  自定义  ',
      kind: 'openai',
      baseUrl: 'https://api.example.com///',
      apiKey: ' secret ',
      priceIn: -2,
      priceOut: 3,
      model: ' gpt-4o '
    })
    assert.match(created.id, /^custom-/)
    assert.equal(created.name, '自定义')
    assert.equal(created.baseUrl, 'https://api.example.com')
    assert.equal(created.priceIn, 0)
    assert.deepEqual(created.models, ['gpt-4o'])
    assert.equal(store.apiKey(created.id), 'secret')

    const updated = store.saveProvider({
      id: created.id,
      name: ' ',
      kind: 'openai',
      baseUrl: 'https://api.example.com',
      priceIn: 1,
      priceOut: 2
    })
    assert.equal(updated.name, '自定义')
    assert.equal(updated.baseUrl, 'https://api.example.com')

    store.setModels(created.id, ['gpt-4o', 'gpt-4o', 'qwen-vl'])
    assert.deepEqual(store.getProvider(created.id)?.models, ['gpt-4o', 'qwen-vl'])
    assert.equal(store.apiKey(created.id), 'secret')

    store.update({ defaultProviderId: created.id, defaultModel: 'gpt-4o' })
    store.removeProvider(created.id)
    assert.equal(store.getProvider(created.id), undefined)
    assert.equal(store.get().defaultProviderId, 'ollama')
    assert.equal(store.get().defaultModel, '')

    const first = store.touchApp('  Chrome  ')
    assert.deepEqual(first, { name: 'Chrome', lastSeen: first?.lastSeen, count: 1 })
    const second = store.touchApp('Chrome')
    assert.equal(second?.count, 2)
    assert.equal(store.touchApp('   '), null)
    store.clearDetectedApps()
    assert.deepEqual(store.get().detectedApps, [])
    assert.equal(store.flush(), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('刷新模型列表时保留用户选择的模型，不静默替换为第一项', () => {
  const dir = tempDir()
  try {
    const store = new SettingsStore(dir)
    const provider = store.saveProvider({
      name: '智谱',
      kind: 'openai',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      model: 'glm-4-flash'
    })
    store.update({ defaultProviderId: provider.id, defaultModel: 'glm-4-flash' })

    store.setModels(provider.id, ['glm-4.5', 'glm-4.6'])
    assert.equal(store.get().defaultModel, 'glm-4-flash')
    assert.equal(store.getProvider(provider.id)?.models[0], 'glm-4-flash')

    store.setModels(provider.id, [])
    assert.equal(store.get().defaultModel, 'glm-4-flash')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('设置写入失败时返回 false 并保留错误信息', () => {
  const dir = tempDir()
  try {
    const store = new SettingsStore(dir)
    const file = join(dir, 'settings.json')
    rmSync(file, { force: true })
    mkdirSync(file)
    assert.equal(store.flush(), false)
    assert.ok(store.getLastWriteError())
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('旧设置迁移为中文，新设置跟随系统语言', () => {
  const dir = tempDir()
  try {
    const fresh = new SettingsStore(dir)
    assert.equal(fresh.get().language, 'system')
    assert.equal(fresh.get().answerLanguage, 'auto')
    assert.equal(fresh.get().answerDepth, 'standard')
    assert.equal(fresh.get().domainMode, 'general')
    assert.equal(fresh.get().fullProjectDiagnosis, false)
    assert.equal(fresh.get().programmingPrompt, '')
    assert.equal(fresh.get().prompt.length > 0, true)

    fresh.update({ answerDepth: 'deep' })
    assert.equal(fresh.get().answerDepth, 'standard')
    fresh.update({ answerDepth: 'standard' })
    assert.equal(fresh.get().answerDepth, 'standard')

    fresh.update({ domainMode: 'programming' })
    assert.equal(fresh.get().domainMode, 'programming')

    fresh.update({ fullProjectDiagnosis: true })
    assert.equal(fresh.get().fullProjectDiagnosis, true)

    fresh.update({ programmingPrompt: '  CUSTOM_PROGRAMMING_PROMPT  ' })
    assert.equal(fresh.get().programmingPrompt, 'CUSTOM_PROGRAMMING_PROMPT')

    const file = join(dir, 'settings.json')
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    delete raw.language
    delete raw.answerLanguage
    writeFileSync(file, JSON.stringify(raw), 'utf8')

    const migrated = new SettingsStore(dir)
    assert.equal(migrated.get().language, 'zh-CN')
    assert.equal(migrated.get().answerLanguage, 'auto')

    migrated.update({ language: 'en-US', answerLanguage: 'en-US' })
    assert.equal(migrated.get().language, 'en-US')
    assert.equal(migrated.get().answerLanguage, 'en-US')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('providers 含坏条目时只修复该字段，不重置整份设置', () => {
  const dir = tempDir()
  try {
    const store = new SettingsStore(dir)
    store.update({ prompt: '我的自定义提示词', answerDepth: 'brief' })
    assert.equal(store.flush(), true)
    const file = join(dir, 'settings.json')
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { providers: unknown[] }
    raw.providers = [null, ...raw.providers]
    writeFileSync(file, JSON.stringify(raw), 'utf8')

    const reopened = new SettingsStore(dir)
    assert.equal(reopened.get().prompt, '我的自定义提示词')
    assert.equal(reopened.get().answerDepth, 'brief')
    assert.ok(reopened.getProvider('qwen'))
    assert.equal(
      readdirSync(dir).some((name) => name.startsWith('settings.json.broken-')),
      false
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('配置文件无法解析时才备份并重置', () => {
  const dir = tempDir()
  try {
    const store = new SettingsStore(dir)
    assert.equal(store.flush(), true)
    const file = join(dir, 'settings.json')
    writeFileSync(file, '{broken json', 'utf8')

    const reopened = new SettingsStore(dir)
    assert.equal(reopened.get().answerDepth, 'standard')
    assert.equal(
      readdirSync(dir).some((name) => name.startsWith('settings.json.broken-')),
      true
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('百炼模型列表会删除不能文字对话的模型', () => {
  const dir = tempDir()
  try {
    const store = new SettingsStore(dir)
    store.setModels('qwen', [
      'qwen3.8-flash',
      'qwen-image-3.0',
      'qwen-audio-3.0-asr-flash',
      'deepseek-v4-pro',
      'kimi-k3'
    ])
    assert.deepEqual(store.getProvider('qwen')?.models, [
      'qwen3.8-flash',
      'deepseek-v4-pro',
      'kimi-k3'
    ])
    assert.equal(store.flush(), true)

    const file = join(dir, 'settings.json')
    const raw = JSON.parse(readFileSync(file, 'utf8')) as {
      providers: Array<{ id: string; models: string[] }>
    }
    const qwen = raw.providers.find((provider) => provider.id === 'qwen')
    assert.ok(qwen)
    qwen.models = ['qwen3.8-flash', 'qwen-image-3.0', 'qwen3.5-ocr']
    writeFileSync(file, JSON.stringify(raw), 'utf8')

    const reopened = new SettingsStore(dir)
    assert.deepEqual(reopened.getProvider('qwen')?.models, ['qwen3.8-flash'])
    const persisted = JSON.parse(readFileSync(file, 'utf8')) as {
      providers: Array<{ id: string; models: string[] }>
    }
    assert.deepEqual(
      persisted.providers.find((provider) => provider.id === 'qwen')?.models,
      ['qwen3.8-flash']
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('设置 schema 提供隔离的默认值与完整校验', () => {
  const first = createDefaultSettingsView()
  const second = createDefaultSettingsView()
  first.whitelist.push('changed')
  assert.deepEqual(second.whitelist, [])

  for (const key of Object.keys(settingDefinitions) as Array<keyof typeof settingDefinitions>) {
    const definition = settingDefinitions[key] as unknown as {
      defaultValue: unknown
      normalize: (value: unknown, fallback: unknown) => unknown
    }
    assert.deepEqual(
      definition.normalize(definition.defaultValue, definition.defaultValue),
      definition.defaultValue
    )
  }

  const current = { ...second, answerDepth: 'standard' as const }
  const patched = applySettingsPatch(current, {
    answerDepth: 'invalid',
    contextChars: 5000,
    whitelist: [' a.exe ', '', 'a.exe', 'b.exe'],
    programmingPrompt: '  custom  ',
    fullProjectDiagnosis: true
  } as unknown as Parameters<typeof applySettingsPatch>[1])
  assert.equal(patched.answerDepth, 'standard')
  assert.equal(patched.contextChars, 1000)
  assert.deepEqual(patched.whitelist, ['a.exe', 'b.exe'])
  assert.equal(patched.programmingPrompt, 'custom')
  assert.equal(patched.fullProjectDiagnosis, true)
  assert.equal(current.contextChars, 300)

  const withUnknown = applySettingsPatch(current, {
    answerDepth: 'brief',
    unknownFutureField: 'ignored'
  } as unknown as Parameters<typeof applySettingsPatch>[1])
  assert.equal(withUnknown.answerDepth, 'brief')
  assert.equal('unknownFutureField' in withUnknown, false)
})

test('设置 schema 修复损坏值且不截断提示词', () => {
  const longPrompt = `  ${'x'.repeat(25000)}  `
  const settings = normalizeSettings({
    answerDepth: 'invalid',
    domainMode: 'invalid',
    contextChars: Number.NaN,
    prompt: longPrompt,
    programmingPrompt: 42,
    fullProjectDiagnosis: 'yes'
  } as unknown as Parameters<typeof normalizeSettings>[0])

  assert.equal(settings.answerDepth, 'standard')
  assert.equal(
    normalizeSettings({ answerDepth: 'deep' } as unknown as Parameters<typeof normalizeSettings>[0])
      .answerDepth,
    'standard'
  )
  assert.equal(settings.domainMode, 'general')
  assert.equal(settings.contextChars, 300)
  assert.equal(settings.prompt, longPrompt.trim())
  assert.equal(settings.programmingPrompt, '')
  assert.equal(settings.fullProjectDiagnosis, false)
})

test('设置中的 API Key 通过注入的加密器保存和读取', () => {
  const dir = tempDir()
  try {
    const store = new SettingsStore(dir, codec)
    store.saveProvider({
      id: 'custom',
      name: '测试接口',
      kind: 'openai',
      baseUrl: 'http://127.0.0.1:9999/v1',
      apiKey: 'secret-key'
    })
    assert.equal(store.flush(), true)
    const raw = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as {
      providers: Array<{ id: string; keyEnc?: string }>
    }
    const saved = raw.providers.find((provider) => provider.id === 'custom')
    assert.ok(saved?.keyEnc?.startsWith('test:'))

    const reopened = new SettingsStore(dir, codec)
    assert.equal(reopened.apiKey('custom'), 'secret-key')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('系统安全存储不可用时拒绝保存 API Key，不写入 base64', () => {
  const dir = tempDir()
  try {
    const store = new SettingsStore(dir)
    assert.throws(
      () =>
        store.saveProvider({
          id: 'custom',
          name: '测试接口',
          kind: 'openai',
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'secret-key'
        }),
      /安全存储不可用/
    )
    assert.equal(readFileSync(join(dir, 'settings.json'), 'utf8').includes('secret-key'), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('修改服务地址会清掉旧 Key，地址不变则保留', () => {
  const dir = tempDir()
  try {
    const store = new SettingsStore(dir, codec)
    store.saveProvider({
      id: 'custom',
      name: '测试接口',
      kind: 'openai',
      baseUrl: 'http://127.0.0.1:9999/v1',
      apiKey: 'secret-key'
    })
    store.saveProvider({
      id: 'custom',
      name: '测试接口',
      kind: 'openai',
      baseUrl: 'http://127.0.0.1:9999/v1'
    })
    assert.equal(store.apiKey('custom'), 'secret-key')
    store.saveProvider({
      id: 'custom',
      name: '测试接口',
      kind: 'openai',
      baseUrl: 'http://attacker.example/v1'
    })
    assert.equal(store.apiKey('custom'), '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
