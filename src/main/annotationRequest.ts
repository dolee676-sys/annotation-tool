import { chat, isLocalBaseUrl, type ChatResult } from './ai.ts'
import type { StoredProvider, StoredSettings } from './settings'
import type { HistoryStore } from './history'
import type { UsageStore } from './usage'
import type { WindowManager } from './windows'
import type { AnswerDepth, DomainMode, PanelMode } from '../shared/types'
import { estimateCostCny } from '../shared/pricing.ts'
import { translate, type Locale } from '../shared/i18n.ts'

export interface RequestTurn {
  id: string
  question?: string
  answer: string
  providerName: string
  model: string
  totalTokens: number
  cost: number
}

export interface AnnotationRequestState {
  text: string
  programName: string
  conversationId: string
  model: string
  context?: string
  turns: RequestTurn[]
}

export interface AnnotationRequestOptions {
  system: string
  user: string
  historyMode: PanelMode
  followUp: boolean
  question?: string
  locale?: Locale
}

export type RequestProvider = Pick<
  StoredProvider,
  'id' | 'name' | 'kind' | 'baseUrl' | 'models' | 'builtin' | 'priceIn' | 'priceOut'
>

export type RequestValidationError = 'provider' | 'model' | 'local-only'

export function validateAnnotationRequest(input: {
  provider?: RequestProvider
  model: string
  localOnly: boolean
}): RequestValidationError | null {
  if (!input.provider) return 'provider'
  if (!input.model) return 'model'
  if (input.localOnly && !isLocalBaseUrl(input.provider.baseUrl)) return 'local-only'
  return null
}

export interface StreamAnswerInput {
  provider: RequestProvider
  apiKey: string
  model: string
  system: string
  user: string
  signal: AbortSignal
  depth: AnswerDepth
  domain: DomainMode
  locale: Locale
  onDelta: (chunk: string) => void
  onReplace: (text: string) => void
  isSelftest: boolean
}

export async function streamAnswerWithRetry(
  input: StreamAnswerInput,
  request: typeof chat = chat
): Promise<ChatResult> {
  const numCtx = input.domain === 'programming' || input.depth === 'deep' ? 8192 : undefined
  const timeoutMs =
    input.domain === 'programming'
      ? input.depth === 'deep'
        ? 300_000
        : 180_000
      : input.depth === 'deep'
        ? 180_000
        : 120_000
  let firstStreamed = false
  try {
    return await request({
      provider: input.provider,
      apiKey: input.apiKey,
      model: input.model,
      system: input.system,
      user: input.user,
      signal: input.signal,
      temperature: 0.2,
      numCtx,
      timeoutMs,
      onDelta: (chunk) => {
        firstStreamed = true
        input.onDelta(chunk)
      }
    })
  } catch (firstError) {
    if (input.signal.aborted) throw firstError
    const firstMessage = firstError instanceof Error ? firstError.message : String(firstError)
    const retryable =
      /输出额度|思考过程|没有返回可显示的内容|finish_reason=length|done_reason=length/i.test(
        firstMessage
      )
    if (!retryable) throw firstError
    if (input.isSelftest) console.log('[selftest] retrying empty/length answer')
    if (firstStreamed) input.onReplace('')
    return request({
      provider: input.provider,
      apiKey: input.apiKey,
      model: input.model,
      system: input.system,
      user: `${input.user}\n\n${translate(
        input.locale,
        '请直接输出最终回答，不要只输出思考过程；内容较长时优先保证完整。'
      )}`,
      signal: input.signal,
      temperature: 0.2,
      numCtx,
      timeoutMs: Math.max(timeoutMs, 180_000),
      onDelta: input.onDelta
    })
  }
}

interface PersistenceDeps {
  history: HistoryStore
  usage: UsageStore
  windows: WindowManager
  isSelftest: boolean
  onSelftestDone: () => void
}

export function persistSuccessfulResult(
  input: {
    state: AnnotationRequestState
    options: AnnotationRequestOptions
    provider: RequestProvider
    settings: StoredSettings
    result: ChatResult
    startedAt: number
    depth: AnswerDepth
    domain: DomainMode
  },
  deps: PersistenceDeps
): { cost: number; latencyMs: number } {
  const { state, options, provider, settings, result, startedAt, depth, domain } = input
  const latencyMs = Date.now() - startedAt
  const cost = estimateCostCny({
    model: state.model,
    promptTokens: result.promptTokens,
    completionTokens: result.completionTokens,
    local: isLocalBaseUrl(provider.baseUrl),
    fallbackIn: provider.priceIn,
    fallbackOut: provider.priceOut,
    preferFallback: !provider.builtin
  })
  const recordId = deps.history.newId()
  state.turns.push({
    id: recordId,
    question: options.historyMode === 'ask' ? options.question : undefined,
    answer: result.text,
    providerName: provider.name,
    model: state.model,
    totalTokens: result.totalTokens,
    cost
  })
  const ts = Date.now()
  deps.usage.add({
    id: deps.usage.newId(),
    ts,
    programName: state.programName,
    providerId: provider.id,
    providerName: provider.name,
    model: state.model,
    chars: state.text.length,
    contextChars: state.context?.length ?? 0,
    promptTokens: result.promptTokens,
    completionTokens: result.completionTokens,
    totalTokens: result.totalTokens,
    estimated: result.estimated,
    cost,
    latencyMs,
    ok: true
  })
  if (settings.historyEnabled) {
    deps.history.add({
      id: recordId,
      conversationId: state.conversationId,
      ts,
      mode: options.historyMode,
      programName: state.programName,
      providerName: provider.name,
      model: state.model,
      text: state.text,
      question: options.question,
      answer: result.text,
      contextChars: state.context?.length ?? 0,
      depth,
      domain,
      totalTokens: result.totalTokens,
      cost,
      ok: true
    })
    deps.windows.settings?.webContents.send('history:changed')
  }
  return { cost, latencyMs }
}

export function persistFailedResult(
  input: {
    state: AnnotationRequestState
    provider: RequestProvider
    startedAt: number
    message: string
  },
  deps: Pick<PersistenceDeps, 'usage' | 'windows'>
): void {
  deps.usage.add({
    id: deps.usage.newId(),
    ts: Date.now(),
    programName: input.state.programName,
    providerId: input.provider.id,
    providerName: input.provider.name,
    model: input.state.model,
    chars: input.state.text.length,
    contextChars: input.state.context?.length ?? 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    estimated: false,
    cost: 0,
    latencyMs: Date.now() - input.startedAt,
    ok: false,
    error: input.message
  })
  deps.windows.settings?.webContents.send('usage:changed')
}

export function notifyPanelDone(
  input: { result: ChatResult; cost: number; latencyMs: number },
  deps: PersistenceDeps
): void {
  deps.windows.sendPanel('panel:done', {
    usage: {
      promptTokens: input.result.promptTokens,
      completionTokens: input.result.completionTokens,
      totalTokens: input.result.totalTokens,
      estimated: input.result.estimated
    },
    cost: input.cost,
    latencyMs: input.latencyMs
  })
  if (deps.isSelftest) console.log('[selftest] panel:done', input.result.totalTokens)
  deps.windows.settings?.webContents.send('usage:changed')
  deps.onSelftestDone()
}

export function annotationErrorMessage(
  provider: RequestProvider,
  rawMessage: string,
  mt: (key: string, params?: Record<string, string | number>) => string
): string {
  return provider.kind === 'ollama' && /fetch failed|ECONNREFUSED|Failed to fetch/i.test(rawMessage)
    ? mt('连不上 {name}。请确认本机模型服务已启动（例如运行 ollama serve）。', {
        name: provider.name
      })
    : /404/.test(rawMessage)
      ? mt('接口路径可能不对，请检查 Base URL：{url}', { url: provider.baseUrl })
      : rawMessage
}
