import assert from 'node:assert/strict'
import test from 'node:test'
import { runAnnotationPipeline, type AnnotationPipelineDeps } from '../src/main/annotationPipeline.ts'
import type { ChatResult } from '../src/main/ai.ts'
import type { ActiveAnnotation } from '../src/main/panelState.ts'
import type { SettingsStore } from '../src/main/settings.ts'
import type { WindowManager } from '../src/main/windows.ts'
import type { HistoryStore } from '../src/main/history.ts'
import type { UsageStore } from '../src/main/usage.ts'
import { createDefaultSettingsView } from '../src/shared/settingsSchema.ts'
import type { StreamAnswerInput } from '../src/main/annotationRequest.ts'
import { AnswerCache } from '../src/main/answerCache.ts'

const result: ChatResult = {
  text: '回答',
  promptTokens: 10,
  completionTokens: 5,
  totalTokens: 15,
  estimated: false,
  finishReason: 'stop'
}

const provider = {
  id: 'p',
  name: 'Mock',
  kind: 'openai' as const,
  baseUrl: 'http://127.0.0.1:9999/v1',
  models: ['m'],
  builtin: false,
  priceIn: 0,
  priceOut: 0
}

function active(overrides: Partial<ActiveAnnotation> = {}): ActiveAnnotation {
  return {
    mode: 'ask',
    conversationId: 'c1',
    text: '选中',
    programName: 'app.exe',
    providerId: 'p',
    model: 'm',
    depth: 'standard',
    domain: 'general',
    runId: 0,
    started: true,
    pending: false,
    diagnosing: false,
    lightCheck: false,
    fullCheck: false,
    pinned: false,
    focusedOnce: true,
    panelOpenedAt: 1,
    contextPending: false,
    turns: [],
    controller: null,
    diagnosisController: null,
    ...overrides
  }
}

function deps(
  a: ActiveAnnotation | null,
  events: string[],
  overrides: Partial<AnnotationPipelineDeps> = {}
): AnnotationPipelineDeps {
  const settingsView = { ...createDefaultSettingsView(), localOnly: false, historyEnabled: true }
  return {
    settings: {
      get: () => settingsView,
      getProvider: () => provider,
      apiKey: () => ''
    } as unknown as SettingsStore,
    windows: {
      sendPanel: (channel: string) => events.push(channel)
    } as unknown as WindowManager,
    history: {
      newId: () => 'h1',
      add: () => {
        events.push('history')
        return true
      }
    } as unknown as HistoryStore,
    usage: {
      newId: () => 'u1',
      add: (record: { ok: boolean }) => events.push(`usage:${record.ok}`)
    } as unknown as UsageStore,
    isSelftest: false,
    getActive: () => a,
    uiLocale: () => 'zh-CN',
    mt: (key) => key,
    buildReset: () => ({}),
    onSelftestDone: () => {},
    ...overrides
  }
}

test('未派发时返回 false 且不发 reset', async () => {
  const events: string[] = []
  const a = active()
  const d = deps(a, events, { getActive: () => null })
  assert.equal(await runAnnotationPipeline(d, a, { system: 's', user: 'u', historyMode: 'ask', followUp: true }), false)
  assert.deepEqual(events, [])
})

test('服务商/模型/本机模式校验失败会发错误并结束', async () => {
  const settingsView = { ...createDefaultSettingsView(), localOnly: false, historyEnabled: true }
  const scenarios: Array<{
    a: ActiveAnnotation
    settings: SettingsStore
  }> = [
    {
      a: active(),
      settings: {
        get: () => settingsView,
        getProvider: () => undefined,
        apiKey: () => ''
      } as unknown as SettingsStore
    },
    {
      a: active({ model: '' }),
      settings: {
        get: () => settingsView,
        getProvider: () => provider,
        apiKey: () => ''
      } as unknown as SettingsStore
    },
    {
      a: active(),
      settings: {
        get: () => ({ ...settingsView, localOnly: true }),
        getProvider: () => ({ ...provider, baseUrl: 'https://example.com/v1' }),
        apiKey: () => ''
      } as unknown as SettingsStore
    }
  ]
  for (const scenario of scenarios) {
    const events: string[] = []
    const d = deps(scenario.a, events, { settings: scenario.settings })
    assert.equal(
      await runAnnotationPipeline(d, scenario.a, {
        system: 's',
        user: 'u',
        historyMode: 'ask',
        followUp: true,
        question: 'q'
      }),
      true
    )
    assert.ok(events.includes('panel:error'))
  }
})

test('成功流式回答会写历史、用量并通知完成', async () => {
  const events: string[] = []
  const a = active()
  const stream = (async (input: StreamAnswerInput) => {
    input.onDelta('hello')
    return result
  }) as never
  const d = deps(a, events, { streamAnswer: stream })
  const ok = await runAnnotationPipeline(d, a, {
    system: 's',
    user: 'u',
    historyMode: 'ask',
    followUp: true,
    question: 'q'
  })
  assert.equal(ok, true)
  assert.equal(a.pending, false)
  assert.equal(a.turns.length, 1)
  assert.ok(events.includes('panel:reset'))
  assert.ok(events.includes('panel:done'))
  assert.ok(events.includes('usage:true'))
  assert.ok(events.includes('history'))
})

test('相同请求命中答案缓存时不再调用模型', async () => {
  const events: string[] = []
  const a = active()
  const cache = new AnswerCache()
  const key = cache.key(['p', 'm', 'standard', 'general', 's', 'u'])
  cache.set(key, result)
  let called = 0
  const stream = (async () => {
    called += 1
    return result
  }) as never
  const d = deps(a, events, { streamAnswer: stream, cache })
  assert.equal(
    await runAnnotationPipeline(d, a, { system: 's', user: 'u', historyMode: 'ask', followUp: true }),
    true
  )
  assert.equal(called, 0)
  assert.ok(events.includes('panel:replace'))
  assert.ok(events.includes('panel:done'))
  assert.equal(a.turns.length, 1)
})

test('模型错误会发错误卡并写失败用量', async () => {
  const events: string[] = []
  const a = active()
  const stream = (async () => {
    throw new Error('boom')
  }) as never
  const d = deps(a, events, { streamAnswer: stream })
  assert.equal(
    await runAnnotationPipeline(d, a, { system: 's', user: 'u', historyMode: 'ask', followUp: true }),
    true
  )
  assert.ok(events.includes('panel:error'))
  assert.ok(events.includes('usage:false'))
  assert.equal(a.pending, false)
})
