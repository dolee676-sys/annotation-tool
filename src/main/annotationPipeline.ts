import type { Locale } from '../shared/i18n.ts'
import type { PanelMode } from '../shared/types.ts'
import {
  annotationErrorMessage,
  notifyPanelDone,
  persistFailedResult,
  persistSuccessfulResult,
  programmingContextNotice,
  streamAnswerWithRetry,
  validateAnnotationRequest
} from './annotationRequest.ts'
import { isAllowedProviderUrl } from '../shared/urlSafety.ts'
import type { ActiveAnnotation } from './panelState.ts'
import type { SettingsStore } from './settings.ts'
import type { WindowManager } from './windows.ts'
import type { HistoryStore } from './history.ts'
import type { UsageStore } from './usage.ts'
import type { AnswerCache } from './answerCache.ts'

export interface AnnotationPipelineDeps {
  settings: SettingsStore
  windows: WindowManager
  history: HistoryStore
  usage: UsageStore
  isSelftest: boolean
  getActive: () => ActiveAnnotation | null
  uiLocale: () => Locale
  mt: (key: string, params?: Record<string, string | number>) => string
  buildReset: (
    a: ActiveAnnotation,
    providerName: string,
    followUp: boolean,
    question: string | undefined,
    files: string[],
    replaceLast: boolean
  ) => Record<string, unknown>
  onSelftestDone: () => void
  streamAnswer?: typeof streamAnswerWithRetry
  cache?: AnswerCache
}

export interface AnnotationRunOptions {
  system: string
  user: string
  historyMode: PanelMode
  followUp: boolean
  question?: string
  files?: string[]
  replaceLast?: boolean
  locale?: Locale
  bypassCache?: boolean
}

export async function runAnnotationPipeline(
  deps: AnnotationPipelineDeps,
  a: ActiveAnnotation,
  options: AnnotationRunOptions
): Promise<boolean> {
  // 只有“完全没派发”才返回 false；已发 panel:reset 后失败也返回 true，
  // 否则渲染层会误以为没发生，回填输入或恢复旧卡，出现双卡/幽灵轮次。
  if (deps.getActive() !== a || a.pending || a.diagnosing) return false
  const runId = ++a.runId
  a.controller?.abort()
  const controller = new AbortController()
  a.controller = controller
  a.pending = true

  const s = deps.settings.get()
  const provider = deps.settings.getProvider(a.providerId)
  deps.windows.sendPanel(
    'panel:reset',
    deps.buildReset(
      a,
      provider?.name ?? a.providerId,
      options.followUp,
      options.question,
      options.files ?? [],
      options.replaceLast === true
    )
  )

  const sendError = (message: string): void => {
    deps.windows.sendPanel('panel:error', { message })
  }

  const validation = validateAnnotationRequest({
    provider,
    model: a.model,
    localOnly: s.localOnly
  })
  if (validation) {
    a.pending = false
    if (validation === 'provider') {
      sendError(deps.mt('这个模型服务已不存在，请到设置里重新选择。'))
    } else if (validation === 'model') {
      sendError(
        deps.mt('还没有选择 AI。请打开设置 → 模型服务，选一家 AI、选一个模型，然后填入 API Key。')
      )
    } else if (provider) {
      sendError(
        deps.mt('已开启「仅本机」模式，但 {name} 指向非本机地址（{url}），请求已被阻止。', {
          name: provider.name,
          url: provider.baseUrl
        })
      )
    }
    return true
  }
  if (!provider) return true
  if (!isAllowedProviderUrl(provider.baseUrl)) {
    a.pending = false
    sendError(deps.mt('云端服务必须使用 HTTPS；HTTP 只允许本机或内网地址'))
    return true
  }

  const startedAt = Date.now()
  // 本机 Ollama 编程模式固定 8K 上下文：发送前先估算，超出时在完成行给出提示，避免静默截断。
  const contextNotice = programmingContextNotice({
    domain: a.domain,
    providerKind: provider.kind,
    system: options.system,
    user: options.user,
    locale: options.locale ?? deps.uiLocale()
  })
  const persistenceDeps = {
    history: deps.history,
    usage: deps.usage,
    windows: deps.windows,
    isSelftest: deps.isSelftest,
    onSelftestDone: deps.onSelftestDone
  }
  const cacheKey =
    deps.cache && !options.bypassCache
      ? deps.cache.key([
          provider.id,
          a.model,
          a.depth,
          a.domain,
          options.system,
          options.user
        ])
      : null
  if (cacheKey && deps.cache) {
    const cached = deps.cache.get(cacheKey)
    if (cached) {
      a.pending = false
      deps.windows.sendPanel('panel:replace', { text: cached.text })
      const saved = persistSuccessfulResult(
        {
          state: a,
          options,
          provider,
          settings: s,
          result: cached,
          startedAt,
          depth: a.depth,
          domain: a.domain,
          costOverride: 0
        },
        persistenceDeps
      )
      notifyPanelDone({ result: cached, ...saved }, persistenceDeps)
      return true
    }
  }
  let pendingDelta = ''
  let deltaTimer: NodeJS.Timeout | null = null
  const flushDelta = (): void => {
    if (deltaTimer) {
      clearTimeout(deltaTimer)
      deltaTimer = null
    }
    if (!pendingDelta) return
    const chunk = pendingDelta
    pendingDelta = ''
    if (deps.getActive() === a && runId === a.runId) {
      deps.windows.sendPanel('panel:delta', { chunk })
    }
  }
  const onDelta = (chunk: string): void => {
    pendingDelta += chunk
    if (pendingDelta.length >= 400) {
      flushDelta()
      return
    }
    if (!deltaTimer) deltaTimer = setTimeout(flushDelta, 50)
  }
  const stream = deps.streamAnswer ?? streamAnswerWithRetry
  try {
    const result = await stream({
      provider,
      apiKey: deps.settings.apiKey(provider.id),
      model: a.model,
      system: options.system,
      user: options.user,
      signal: controller.signal,
      depth: a.depth,
      domain: a.domain,
      locale: options.locale ?? deps.uiLocale(),
      onDelta,
      onReplace: (text) => {
        pendingDelta = ''
        if (deltaTimer) {
          clearTimeout(deltaTimer)
          deltaTimer = null
        }
        deps.windows.sendPanel('panel:replace', { text })
      },
      isSelftest: deps.isSelftest
    })
    flushDelta()
    if (deps.getActive() !== a || runId !== a.runId) return true
    if (cacheKey && deps.cache) deps.cache.set(cacheKey, result)

    a.pending = false
    const { cost, latencyMs } = persistSuccessfulResult(
      {
        state: a,
        options,
        provider,
        settings: s,
        result,
        startedAt,
        depth: a.depth,
        domain: a.domain
      },
      persistenceDeps
    )
    notifyPanelDone({ result, cost, latencyMs, notice: contextNotice }, persistenceDeps)
    return true
  } catch (error) {
    flushDelta()
    if (controller.signal.aborted || deps.getActive() !== a || runId !== a.runId) return true
    a.pending = false
    const rawMessage = error instanceof Error ? error.message : String(error)
    if (deps.isSelftest) console.log('[selftest] panel:error', rawMessage)
    const hint = annotationErrorMessage(provider, rawMessage, deps.mt)
    sendError(hint)
    persistFailedResult({ state: a, provider, startedAt, message: hint }, persistenceDeps)
    return true
  }
}
