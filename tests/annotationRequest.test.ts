import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatOptions, ChatResult } from '../src/main/ai.ts'
import {
  annotationErrorMessage,
  notifyPanelDone,
  persistFailedResult,
  persistSuccessfulResult,
  streamAnswerWithRetry,
  validateAnnotationRequest,
  type AnnotationRequestState,
  type RequestProvider,
  type StreamAnswerInput
} from '../src/main/annotationRequest.ts'
import { createDefaultSettingsView } from '../src/shared/settingsSchema.ts'
import type { HistoryStore } from '../src/main/history.ts'
import type { UsageStore } from '../src/main/usage.ts'
import type { WindowManager } from '../src/main/windows.ts'

const provider: RequestProvider = {
  id: 'local',
  name: '本机',
  kind: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  models: ['demo'],
  builtin: true,
  priceIn: 0,
  priceOut: 0
}

const result: ChatResult = {
  text: '回答',
  promptTokens: 10,
  completionTokens: 5,
  totalTokens: 15,
  estimated: true,
  finishReason: 'stop'
}

function streamInput(): StreamAnswerInput {
  return {
    provider,
    apiKey: '',
    model: 'demo',
    system: 'system',
    user: 'user',
    signal: new AbortController().signal,
    depth: 'standard',
    domain: 'programming',
    locale: 'zh-CN',
    onDelta: () => {},
    onReplace: () => {},
    isSelftest: false
  }
}

function requestState(): AnnotationRequestState {
  return {
    text: '选中',
    programName: 'app.exe',
    conversationId: 'conversation',
    model: 'demo',
    context: '上下文',
    turns: []
  }
}

function persistence(events: string[]): {
  history: HistoryStore
  usage: UsageStore
  windows: WindowManager
  isSelftest: boolean
  onSelftestDone: () => void
} {
  return {
    history: {
      newId: () => 'history-id',
      add: () => events.push('history')
    } as unknown as HistoryStore,
    usage: {
      newId: () => 'usage-id',
      add: (record: { ok: boolean }) => events.push(`usage:${record.ok}`)
    } as unknown as UsageStore,
    windows: {
      sendPanel: (channel: string) => events.push(channel),
      settings: { webContents: { send: (channel: string) => events.push(channel) } }
    } as unknown as WindowManager,
    isSelftest: false,
    onSelftestDone: () => events.push('selftest-done')
  }
}

test('请求校验按服务商、模型、本机限制顺序失败', () => {
  assert.equal(validateAnnotationRequest({ model: '', localOnly: true }), 'provider')
  assert.equal(
    validateAnnotationRequest({ provider, model: '', localOnly: true }),
    'model'
  )
  assert.equal(
    validateAnnotationRequest({
      provider: { ...provider, baseUrl: 'https://example.com/v1' },
      model: 'demo',
      localOnly: true
    }),
    'local-only'
  )
  assert.equal(validateAnnotationRequest({ provider, model: 'demo', localOnly: true }), null)
})

test('流式请求保留增强编程档的上下文与超时参数', async () => {
  const calls: ChatOptions[] = []
  const fake = (async (options: ChatOptions) => {
    calls.push(options)
    return result
  }) as typeof import('../src/main/ai.ts').chat

  assert.equal(await streamAnswerWithRetry(streamInput(), fake), result)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].numCtx, 8192)
  assert.equal(calls[0].timeoutMs, 180_000)
})

test('通用档流式请求不带项目上下文且使用通用超时', async () => {
  const calls: ChatOptions[] = []
  const fake = (async (options: ChatOptions) => {
    calls.push(options)
    return result
  }) as typeof import('../src/main/ai.ts').chat

  assert.equal(
    await streamAnswerWithRetry({ ...streamInput(), domain: 'general' }, fake),
    result
  )
  assert.equal(calls.length, 1)
  assert.equal(calls[0].numCtx, undefined)
  assert.equal(calls[0].timeoutMs, 120_000)
})

test('长度截断会从断点续写，不整段重画也不重复计费', async () => {
  const calls: ChatOptions[] = []
  const replaced: string[] = []
  const fake = (async (options: ChatOptions) => {
    calls.push(options)
    if (calls.length === 1) {
      options.onDelta?.('残片')
      throw new Error('finish_reason=length')
    }
    return { ...result, text: '补全' }
  }) as typeof import('../src/main/ai.ts').chat

  const merged = await streamAnswerWithRetry(
    { ...streamInput(), onReplace: (text) => replaced.push(text) },
    fake
  )
  assert.equal(calls.length, 2)
  assert.deepEqual(replaced, [])
  assert.match(calls[1].user, /【已输出部分】/)
  assert.match(calls[1].user, /残片/)
  assert.match(calls[1].user, /从断点继续/)
  assert.equal(merged.text, '残片补全')
  assert.ok(merged.totalTokens > result.totalTokens)
  assert.equal(calls[1].timeoutMs, 180_000)
})

test('普通错误不重试，中止后也不重试', async () => {
  let calls = 0
  const fake = (async () => {
    calls += 1
    throw new Error('boom')
  }) as typeof import('../src/main/ai.ts').chat
  await assert.rejects(streamAnswerWithRetry(streamInput(), fake), /boom/)
  assert.equal(calls, 1)

  const controller = new AbortController()
  controller.abort()
  calls = 0
  const aborted = (async () => {
    calls += 1
    throw new Error('finish_reason=length')
  }) as typeof import('../src/main/ai.ts').chat
  await assert.rejects(
    streamAnswerWithRetry({ ...streamInput(), signal: controller.signal }, aborted),
    /finish_reason=length/
  )
  assert.equal(calls, 1)
})

test('成功结果按顺序写历史、用量并通知面板', () => {
  const events: string[] = []
  const deps = persistence(events)
  const state = requestState()
  state.turns = Array.from({ length: 8 }, (_, index) => ({
    id: String(index),
    answer: '旧回答',
    providerName: '本机',
    model: 'demo',
    totalTokens: 1,
    cost: 0
  }))
  const settings = {
    ...createDefaultSettingsView(),
    promptStandardVersion: 2,
    providers: []
  }
  const saved = persistSuccessfulResult(
    {
      state,
      options: {
        system: 'system',
        user: 'user',
        historyMode: 'ask',
        followUp: true,
        question: '问题'
      },
      provider,
      settings,
      result,
      startedAt: Date.now() - 10,
      depth: 'standard',
      domain: 'programming'
    },
    deps
  )
  assert.equal(saved.cost, 0)
  assert.equal(state.turns.length, 9)
  assert.equal(state.turns[8].answer, '回答')
  assert.equal(state.turns[8].question, '问题')
  assert.deepEqual(events, ['usage:true', 'history', 'history:changed'])

  notifyPanelDone({ result, ...saved }, deps)
  assert.deepEqual(events.slice(-3), ['panel:done', 'usage:changed', 'selftest-done'])
})

test('设置窗口通知失败时保存结果不抛错', () => {
  const events: string[] = []
  const deps = persistence(events)
  deps.windows = {
    settings: {
      isDestroyed: () => false,
      webContents: {
        send: () => {
          throw new Error('Object has been destroyed')
        }
      }
    }
  } as unknown as WindowManager
  const state = requestState()
  const saved = persistSuccessfulResult(
    {
      state,
      options: { system: 'system', user: 'user', historyMode: 'ask', followUp: false },
      provider,
      settings: { ...createDefaultSettingsView(), promptStandardVersion: 2, providers: [] },
      result,
      startedAt: Date.now() - 10,
      depth: 'standard',
      domain: 'general'
    },
    deps
  )
  assert.equal(saved.cost, 0)
  assert.equal(state.turns.length, 1)
  assert.deepEqual(events, ['usage:true', 'history'])
})

test('失败结果只写失败用量并通知用量更新', () => {
  const events: string[] = []
  persistFailedResult(
    { state: requestState(), provider, startedAt: Date.now() - 10, message: 'boom' },
    persistence(events)
  )
  assert.deepEqual(events, ['usage:false', 'usage:changed'])
})

test('错误提示识别本机连接失败与接口 404', () => {
  const mt = (key: string, params?: Record<string, string | number>) => `${key}:${params?.name ?? params?.url ?? ''}`
  assert.match(annotationErrorMessage(provider, 'fetch failed', mt), /连不上/)
  assert.match(annotationErrorMessage(provider, 'HTTP 404', mt), /接口路径/)
  assert.equal(annotationErrorMessage(provider, 'other', mt), 'other')
})
