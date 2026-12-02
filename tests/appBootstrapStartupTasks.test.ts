/**
 * `src/main/appBootstrapStartupTasks.ts`（本地模型补拉）单元测试。
 *
 * 迁移自 appBootstrap.ts 前先确认 tests/appBootstrap.test.ts 的
 * 「本地模型补拉（启动 800ms 后）」已覆盖行为（本地 provider 补拉并补
 * 默认模型、云端与已配置的不探测），那份测试现在继续作为装配层的
 * 回归契约；本文件针对补拉模块本身补装配层测不到的分支：store 为空、
 * 探测失败静默、空结果不落库、变化才广播。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { refreshLocalModels } from '../src/main/appBootstrapStartupTasks.ts'

interface StoreState {
  providers: Array<{ id: string; baseUrl: string; models: string[] }>
  defaultModel: string
}

/** 极简假 store：记录 update/setModels 调用，get 返回可变状态。 */
function makeStore(seed: StoreState) {
  const calls: string[] = []
  const state: StoreState = { ...seed, providers: seed.providers.map((p) => ({ ...p })) }
  const store = {
    get: () => ({ providers: state.providers, defaultModel: state.defaultModel }),
    apiKey: (providerId: string) => {
      calls.push(`apiKey:${providerId}`)
      return 'key'
    },
    setModels: (providerId: string, models: string[]) => {
      calls.push(`setModels:${providerId}=${models.join(',')}`)
      const provider = state.providers.find((p) => p.id === providerId)
      if (provider) provider.models = [...models]
    },
    update: (patch: Record<string, unknown>) => {
      calls.push(`update:${JSON.stringify(patch)}`)
      if (typeof patch['defaultModel'] === 'string') {
        state.defaultModel = patch['defaultModel'] as string
      }
    }
  }
  return { store, calls, state }
}

describe('refreshLocalModels · 探测范围', () => {
  test('未配置模型的本地 provider 被探测，结果落库并补默认模型', async () => {
    const { store, calls, state } = makeStore({
      providers: [{ id: 'lm', baseUrl: 'http://127.0.0.1:1234/v1', models: [] }],
      defaultModel: ''
    })
    const deps = {
      listModels: async () => ['qwen2', 'llama3'],
      isLocalBaseUrl: () => true
    }
    let broadcasted = 0
    await refreshLocalModels(store, deps, () => {
      broadcasted += 1
    })
    assert.deepEqual(calls.filter((c) => c.startsWith('setModels')), ['setModels:lm=qwen2,llama3'])
    assert.ok(calls.some((c) => c.includes('"defaultModel":"qwen2"')), '应补上默认模型')
    assert.equal(state.defaultModel, 'qwen2')
    assert.equal(broadcasted, 1)
  })

  test('云端 provider 不探测', async () => {
    const { store } = makeStore({
      providers: [{ id: 'cloud', baseUrl: 'https://api.example.com/v1', models: [] }],
      defaultModel: ''
    })
    let probed = 0
    await refreshLocalModels(store, { listModels: async () => { probed += 1; return ['m'] }, isLocalBaseUrl: () => false }, () => undefined)
    assert.equal(probed, 0)
  })

  test('已配置模型的 provider 不重复探测', async () => {
    const { store } = makeStore({
      providers: [{ id: 'ready', baseUrl: 'http://127.0.0.1:1234/v1', models: ['already'] }],
      defaultModel: ''
    })
    let probed = 0
    await refreshLocalModels(store, { listModels: async () => { probed += 1; return ['m'] }, isLocalBaseUrl: () => true }, () => undefined)
    assert.equal(probed, 0)
  })

  test('store 还没建好时直接返回，不抛错不探测', async () => {
    let probed = 0
    await refreshLocalModels(null, { listModels: async () => { probed += 1; return ['m'] }, isLocalBaseUrl: () => true }, () => undefined)
    assert.equal(probed, 0)
  })
})

describe('refreshLocalModels · 失败与空结果', () => {
  test('探测失败（本地服务没起）静默跳过，不影响后续 provider', async () => {
    const { store, calls } = makeStore({
      providers: [
        { id: 'down', baseUrl: 'http://127.0.0.1:1111/v1', models: [] },
        { id: 'up', baseUrl: 'http://127.0.0.1:1234/v1', models: [] }
      ],
      defaultModel: ''
    })
    const deps = {
      listModels: async (provider: { id: string }) => {
        if (provider.id === 'down') throw new Error('ECONNREFUSED')
        return ['m1']
      },
      isLocalBaseUrl: () => true
    }
    await assert.doesNotReject(() => refreshLocalModels(store, deps, () => undefined))
    assert.deepEqual(
      calls.filter((c) => c.startsWith('setModels')),
      ['setModels:up=m1']
    )
  })

  test('探测返回空列表时不落库、不补默认模型、不广播', async () => {
    const { store, calls } = makeStore({
      providers: [{ id: 'lm', baseUrl: 'http://127.0.0.1:1234/v1', models: [] }],
      defaultModel: ''
    })
    let broadcasted = 0
    await refreshLocalModels(store, { listModels: async () => [], isLocalBaseUrl: () => true }, () => {
      broadcasted += 1
    })
    assert.deepEqual(calls.filter((c) => c.startsWith('setModels')), [])
    assert.deepEqual(calls.filter((c) => c.startsWith('update:')), [])
    assert.equal(broadcasted, 0)
  })

  test('已有默认模型时不再覆盖', async () => {
    const { store, calls } = makeStore({
      providers: [{ id: 'lm', baseUrl: 'http://127.0.0.1:1234/v1', models: [] }],
      defaultModel: 'existing'
    })
    await refreshLocalModels(store, { listModels: async () => ['qwen2'], isLocalBaseUrl: () => true }, () => undefined)
    assert.deepEqual(calls.filter((c) => c.startsWith('setModels')), ['setModels:lm=qwen2'])
    assert.deepEqual(calls.filter((c) => c.startsWith('update:')), [], '不应覆盖已有默认模型')
  })
})
