import { chat, estimateTokens, isLocalBaseUrl, type ChatResult } from './ai.ts'
import type { StoredProvider, StoredSettings } from './settings.ts'
import type { HistoryStore } from './history.ts'
import type { UsageStore } from './usage.ts'
import type { WindowManager } from './windows.ts'
import type { AnswerDepth, DomainMode, PanelMode } from '../shared/types.ts'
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

/** 编程模式下发给 Ollama 的固定上下文窗口。 */
export const PROGRAMMING_NUM_CTX = 8192

/** 给回答预留的输出空间，避免把上下文顶满导致无法生成。 */
const OUTPUT_RESERVE_TOKENS = 1024

/**
 * 发送前估算提示词是否超出本机模型的上下文窗口。
 * 只对「编程模式 + 本机 Ollama」生效：云端模型由服务商按自身窗口处理，不做截断提示。
 */
export function programmingContextNotice(input: {
  domain: DomainMode
  providerKind: string
  system: string
  user: string
  locale?: Locale
}): string | null {
  if (input.domain !== 'programming' || input.providerKind !== 'ollama') return null
  const promptTokens = estimateTokens(input.system) + estimateTokens(input.user)
  if (promptTokens + OUTPUT_RESERVE_TOKENS <= PROGRAMMING_NUM_CTX) return null
  return input.locale === 'en-US'
    ? `Local model context is ${PROGRAMMING_NUM_CTX} tokens, but this request is about ${promptTokens} tokens. The excess may be truncated; use retrieval mode or a cloud model for full diagnosis.`
    : `本机模型上下文为 ${PROGRAMMING_NUM_CTX} tokens，本次发送约 ${promptTokens} tokens，超出部分可能被截断；全盘诊断建议改用智能检索或云端模型。`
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
  const numCtx = input.domain === 'programming' ? PROGRAMMING_NUM_CTX : undefined
  const timeoutMs = input.domain === 'programming' ? 180_000 : 120_000
  let firstStreamed = false
  let streamed = ''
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
        streamed += chunk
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
    if (firstStreamed) {
      // 已经流出的内容不重画；让模型从断点续写，避免整段重发、重复计费。
      const continued = await request({
        provider: input.provider,
        apiKey: input.apiKey,
        model: input.model,
        system: input.system,
        user: `${input.user}\n\n【已输出部分】\n${streamed}\n\n${translate(
          input.locale,
          '请从断点继续，只输出剩余内容，不要重复已输出部分。'
        )}`,
        signal: input.signal,
        temperature: 0.2,
        numCtx,
        timeoutMs: Math.max(timeoutMs, 180_000),
        onDelta: input.onDelta
      })
      const prefixTokens = estimateTokens(streamed)
      return {
        ...continued,
        text: streamed + continued.text,
        completionTokens: continued.completionTokens + prefixTokens,
        totalTokens: continued.totalTokens + prefixTokens
      }
    }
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
    costOverride?: number
  },
  deps: PersistenceDeps
): { cost: number; latencyMs: number } {
  const { state, options, provider, settings, result, startedAt, depth, domain } = input
  const latencyMs = Date.now() - startedAt
  const cost = input.costOverride ?? estimateCostCny({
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
    // 设置窗口可能正好在此时关闭；通知失败不能把已完成的回答当成模型错误。
    try {
      const settingsWindow = deps.windows.settings
      if (!settingsWindow?.isDestroyed?.()) settingsWindow?.webContents.send('history:changed')
    } catch {
      /* 窗口已销毁时忽略 */
    }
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
  input: { result: ChatResult; cost: number; latencyMs: number; notice?: string | null },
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
    latencyMs: input.latencyMs,
    ...(input.notice ? { notice: input.notice } : {})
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
