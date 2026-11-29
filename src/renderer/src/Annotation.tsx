import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AnswerDepth, DomainMode, PanelDone, PanelInit, PanelMode } from '../../shared/types'
import { formatCny, formatUsageMultiplier } from '../../shared/pricing'
import { modelDisplayName } from '../../shared/modelCatalog'
import { translate, type Locale } from '../../shared/i18n'
import { presetDisplayName } from '../../shared/presets'
import { insertCardAt, shouldReplaceLastCard } from './logic/followUp'

marked.setOptions({ gfm: true, breaks: true })

export function Chip(): JSX.Element {
  const [busy, setBusy] = useState<'annotate' | 'ask' | null>(null)
  const [appearId, setAppearId] = useState(0)
  const [locale, setLocale] = useState<Locale>('zh-CN')
  const english = locale === 'en-US'
  const t = (key: string): string => translate(locale, key)

  useEffect(() => {
    const refreshLocale = (): void => {
      void window.zhujie.getLocale().then(setLocale)
    }
    refreshLocale()
    return window.zhujie.onAppear(() => {
      refreshLocale()
      setAppearId((value) => value + 1)
    })
  }, [])

  const trigger = (action: 'annotate' | 'ask'): void => {
    if (busy) return
    setBusy(action)
    void window.zhujie.chipClick(action).finally(() => setBusy(null))
  }

  return (
    <div className="chip-host" key={appearId}>
      <div className={`chip-shell${english ? ' en' : ''}${busy ? ' busy' : ''}`}>
        <button
          className="chip-half left"
          title={t('AI 注解这段文字')}
          aria-label={t('注解')}
          disabled={Boolean(busy)}
          onClick={() => trigger('annotate')}
        >
          {english ? 'Explain' : '注'}
        </button>
        <button
          className="chip-half right"
          title={t('就这段文字向 AI 提问')}
          aria-label={t('提问')}
          disabled={Boolean(busy)}
          onClick={() => trigger('ask')}
        >
          {english ? 'Ask' : '问'}
        </button>
      </div>
    </div>
  )
}

type Status = 'idle' | 'waiting' | 'streaming' | 'done' | 'error'

interface ResetPayload {
  mode: PanelMode
  followUp?: boolean
  replaceLast?: boolean
  question?: string
  files?: string[]
  providerId: string
  providerName: string
  model: string
  depth: AnswerDepth
  domain: DomainMode
  fullProjectDiagnosis: boolean
  lightCheck: boolean
  localOnly: boolean
}

interface FollowUp {
  id: number
  question: string
  answer: string
  files?: string[]
  status: Status
  error: string
  meta: PanelDone | null
}

function Markdown({ text }: { text: string }): JSX.Element {
  const html = useMemo(
    () => (text ? DOMPurify.sanitize(marked.parse(text) as string) : ''),
    [text]
  )
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
}

function MetaLine({ meta }: { meta: PanelDone }): JSX.Element {
  return (
    <div className="block-meta">
      {meta.usage.estimated ? '≈' : ''}
      {meta.usage.totalTokens.toLocaleString()} tokens · {formatCny(meta.cost)} ·{' '}
      {Math.max(1, Math.round(meta.latencyMs / 100) / 10)}s
    </div>
  )
}

export function Panel(): JSX.Element {
  const [init, setInit] = useState<PanelInit | null>(null)
  const [mode, setMode] = useState<PanelMode>('annotate')
  const [model, setModel] = useState('')
  const [depth, setDepth] = useState<AnswerDepth>('standard')
  const [domain, setDomain] = useState<DomainMode>('general')
  const [fullProjectDiagnosis, setFullProjectDiagnosis] = useState(false)
  const [lightCheck, setLightCheck] = useState(false)
  const [initialAnswer, setInitialAnswer] = useState('')
  const [initialStatus, setInitialStatus] = useState<Status>('waiting')
  const [initialError, setInitialError] = useState('')
  const [initialMeta, setInitialMeta] = useState<PanelDone | null>(null)
  const [diagnosisMessage, setDiagnosisMessage] = useState('')
  const [followUps, setFollowUps] = useState<FollowUp[]>([])
  const [question, setQuestion] = useState('')
  const [pinnedOpen, setPinnedOpen] = useState(false)
  const [favorited, setFavorited] = useState(false)
  const [favoriteBusy, setFavoriteBusy] = useState(false)
  const [favoriteError, setFavoriteError] = useState('')
  const [copied, setCopied] = useState(false)
  const answerRef = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const stickToBottom = useRef(true)
  const readySent = useRef(false)
  const target = useRef<'initial' | 'followup'>('initial')
  const nextFollowUpId = useRef(1)

  useEffect(() => {
    const offInit = window.zhujie.on('panel:init', (payload: PanelInit) => {
      setInit(payload)
      setMode(payload.mode)
      setModel(payload.model)
      setDepth(payload.depth ?? 'standard')
      setDomain(payload.domain ?? 'general')
      setFullProjectDiagnosis(payload.fullProjectDiagnosis ?? false)
      setLightCheck(payload.lightCheck ?? false)
      setInitialAnswer('')
      setInitialError('')
      setInitialMeta(null)
      setDiagnosisMessage('')
      setInitialStatus(payload.mode === 'ask' ? 'idle' : 'waiting')
      setFollowUps([])
      setQuestion('')
      setPinnedOpen(false)
      setFavorited(false)
      setFavoriteError('')
      target.current = 'initial'
      stickToBottom.current = true
    })
    const offReset = window.zhujie.on('panel:reset', (payload: ResetPayload) => {
      setMode(payload.mode)
      setModel(payload.model)
      if (payload.depth) setDepth(payload.depth)
      if (payload.domain) setDomain(payload.domain)
      if (typeof payload.fullProjectDiagnosis === 'boolean') {
        setFullProjectDiagnosis(payload.fullProjectDiagnosis)
      }
      if (typeof payload.lightCheck === 'boolean') setLightCheck(payload.lightCheck)
      setInitialError('')
      setFavorited(false)
      setFavoriteError('')
      if (payload.followUp) {
        target.current = 'followup'
        setFollowUps((prev) => {
          if (payload.replaceLast && prev.length > 0) {
            const next = [...prev]
            const last = next[next.length - 1]
            next[next.length - 1] = {
              ...last,
              question: payload.question ?? last.question,
              answer: '',
              files: payload.files ?? [],
              status: 'waiting',
              error: '',
              meta: null
            }
            return next
          }
          return [
            ...prev,
            {
              id: nextFollowUpId.current++,
              question: payload.question ?? '',
              answer: '',
              files: payload.files ?? [],
              status: 'waiting',
              error: '',
              meta: null
            }
          ]
        })
        setQuestion('')
      } else {
        target.current = 'initial'
        setInitialAnswer('')
        setInitialMeta(null)
        setInitialStatus(payload.mode === 'ask' ? 'idle' : 'waiting')
        setFollowUps([])
        setQuestion('')
      }
      stickToBottom.current = true
    })
    const offContext = window.zhujie.on('panel:context', (payload) => {
      setInit((prev) => (prev ? { ...prev, ...payload } : prev))
    })
    const offDepth = window.zhujie.on('panel:depth', ({ depth: next }) => {
      setDepth(next)
    })
    const offDomain = window.zhujie.on('panel:domain', ({ domain: next }) => {
      setDomain(next)
    })
    const offDiagnosisOption = window.zhujie.on('panel:diagnosis-option', ({ enabled }) => {
      setFullProjectDiagnosis(enabled)
    })
    const offLightCheckOption = window.zhujie.on('panel:light-check-option', ({ enabled }) => {
      setLightCheck(enabled)
    })
    const offDiagnosis = window.zhujie.on('panel:diagnosis', ({ message }) => {
      setDiagnosisMessage(message)
    })
    const offReplace = window.zhujie.on('panel:replace', ({ text }) => {
      setDiagnosisMessage('')
      if (target.current === 'followup') {
        setFollowUps((prev) => {
          if (prev.length === 0) return prev
          const next = [...prev]
          const last = { ...next[next.length - 1] }
          last.answer = text
          next[next.length - 1] = last
          return next
        })
      } else {
        setInitialAnswer(text)
      }
    })
    const offDelta = window.zhujie.on('panel:delta', ({ chunk }: { chunk: string }) => {
      setDiagnosisMessage('')
      if (target.current === 'followup') {
        setFollowUps((prev) => {
          if (prev.length === 0) return prev
          const next = [...prev]
          const last = { ...next[next.length - 1] }
          last.answer += chunk
          last.status = 'streaming'
          next[next.length - 1] = last
          return next
        })
      } else {
        setInitialAnswer((prev) => prev + chunk)
        setInitialStatus('streaming')
      }
    })
    const offDone = window.zhujie.on('panel:done', (payload: PanelDone) => {
      setDiagnosisMessage('')
      if (target.current === 'followup') {
        setFollowUps((prev) => {
          if (prev.length === 0) return prev
          const next = [...prev]
          const last = { ...next[next.length - 1] }
          last.status = 'done'
          last.meta = payload
          next[next.length - 1] = last
          return next
        })
      } else {
        setInitialMeta(payload)
        setInitialStatus('done')
      }
    })
    const offError = window.zhujie.on('panel:error', ({ message }: { message: string }) => {
      setDiagnosisMessage('')
      if (target.current === 'followup') {
        setFollowUps((prev) => {
          if (prev.length === 0) return prev
          const next = [...prev]
          const last = { ...next[next.length - 1] }
          last.status = 'error'
          last.error = message
          next[next.length - 1] = last
          return next
        })
      } else {
        setInitialError(message)
        setInitialStatus('error')
      }
    })

    if (!readySent.current) {
      readySent.current = true
      void window.zhujie.panelReady()
    }

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        void window.zhujie.panelClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      offInit()
      offReset()
      offContext()
      offDepth()
      offDomain()
      offDiagnosisOption()
      offLightCheckOption()
      offDiagnosis()
      offReplace()
      offDelta()
      offDone()
      offError()
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  useEffect(() => {
    const el = answerRef.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [initialAnswer, followUps])

  const locale: Locale = init?.locale ?? 'zh-CN'
  const t = (key: string, params?: Record<string, string | number>): string =>
    translate(locale, key, params)

  const groups = useMemo(() => {
    const map = new Map<
      string,
      {
        providerId: string
        providerKey: string
        name: string
        models: Array<{ name: string; free: boolean; multiplier?: number | null }>
      }
    >()
    for (const option of init?.options ?? []) {
      const group = map.get(option.providerId) ?? {
        providerId: option.providerId,
        providerKey: option.presetId ?? option.providerId,
        name: presetDisplayName(
          option.presetId ?? option.providerId,
          option.providerName,
          locale
        ),
        models: []
      }
      if (!group.models.some((item) => item.name === option.model)) {
        group.models.push({
          name: option.model,
          free: Boolean(option.free),
          multiplier: option.multiplier
        })
      }
      map.set(option.providerId, group)
    }
    return Array.from(map.values())
  }, [init, locale])

  const current =
    init?.options.find((o) => o.providerId === init.providerId && o.model === model) ?? null
  const selectedValue = current ? `${current.providerId}::${current.model}` : ''
  const lightModel =
    current?.model === 'glm-4-flash' ||
    current?.model === 'qwen-turbo' ||
    (current?.multiplier != null && current.multiplier > 0 && current.multiplier <= 0.5)

  const busy =
    Boolean(diagnosisMessage) ||
    initialStatus === 'waiting' ||
    initialStatus === 'streaming' ||
    followUps.some((item) => item.status === 'waiting' || item.status === 'streaming')
  const contextPending = Boolean(init?.contextPending)
  const canAsk =
    !busy &&
    !contextPending &&
    (mode === 'ask' || initialStatus === 'done' || initialStatus === 'error')
  const lastFollowUp = followUps[followUps.length - 1]
  const canFavorite =
    !busy && (lastFollowUp ? lastFollowUp.status === 'done' : initialStatus === 'done')

  const toggleFavorite = async (): Promise<void> => {
    if (!canFavorite || favoriteBusy) return
    setFavoriteBusy(true)
    setFavoriteError('')
    try {
      const result = await window.zhujie.panelFavorite()
      if (result.ok) setFavorited(result.favorited)
      else setFavoriteError(result.error ?? t('收藏失败'))
    } finally {
      setFavoriteBusy(false)
    }
  }
  const latestStatus = followUps.length ? followUps[followUps.length - 1].status : initialStatus

  const copy = async (): Promise<void> => {
    const parts = [
      initialAnswer,
      ...followUps.map((item) =>
        item.answer
          ? item.question
            ? t('问：{question}\n答：{answer}', {
                question: item.question,
                answer: item.answer
              })
            : item.answer
          : ''
      )
    ].filter(Boolean)
    await window.zhujie.writeClipboard(parts.join('\n\n---\n\n') || init?.text || '')
    setCopied(true)
    setTimeout(() => setCopied(false), 1400)
  }

  const togglePin = (): void => {
    const next = !pinnedOpen
    setPinnedOpen(next)
    void window.zhujie.panelSetPinned(next)
  }

  const submitAsk = (): void => {
    if (composing.current) return
    const text = question.trim()
    if (!text || !canAsk) return
    setQuestion('')
    stickToBottom.current = true
    void window.zhujie.panelAsk({ question: text }).then((ok) => {
      if (!ok) setQuestion((current) => current || text)
    })
  }

  const retryFollowUp = (item: FollowUp): void => {
    stickToBottom.current = true
    if (shouldReplaceLastCard(followUps, item.id)) {
      void window.zhujie.panelAsk({
        question: item.question,
        files: item.files ?? [],
        replaceLast: true
      })
      return
    }
    // 旧错误卡重试按新的一轮追加；只有主进程没派发（返回 false）才把旧卡
    // 原位放回，避免失败后同一问题出现两张错误卡。
    const index = followUps.findIndex((entry) => entry.id === item.id)
    setFollowUps((prev) => prev.filter((entry) => entry.id !== item.id))
    void window.zhujie
      .panelAsk({ question: item.question, files: item.files ?? [] })
      .then((ok) => {
        if (ok) return
        setFollowUps((prev) =>
          prev.some((entry) => entry.id === item.id)
            ? prev
            : insertCardAt(prev, index < 0 ? prev.length : index, item)
        )
      })
  }

  const placeholder = diagnosisMessage
    ? diagnosisMessage
    : contextPending
    ? t('正在读取上下文…')
    : !canAsk
      ? mode === 'annotate' && (initialStatus === 'waiting' || initialStatus === 'streaming')
        ? t('注解完成后可以继续提问…')
        : t('回答中…')
      : mode === 'annotate'
        ? t('对这段内容继续提问…')
        : followUps.length > 0
          ? t('继续问这段文字…')
          : t('想问这段文字什么？')

  const footerStatus = diagnosisMessage
    ? diagnosisMessage
    : contextPending
    ? t('正在读取上下文')
    : busy
      ? initialStatus === 'waiting' && followUps.length === 0
        ? t('正在解析')
        : t('正在回答')
      : latestStatus === 'done'
        ? t('已记录用量')
        : latestStatus === 'error'
          ? t('未完成')
          : mode === 'ask' && followUps.length === 0
            ? t('等你提问')
            : t('准备中')

  return (
    <div className="panel">
      <header className="panel-head">
        <div className="panel-title">
          <span className={mode === 'ask' ? 'panel-mark ask' : 'panel-mark'} aria-hidden="true" />
          <div>
            <strong>{mode === 'ask' ? t('提问') : t('注解')}</strong>
            <span className="panel-source">
              {init?.programName
                ? t('来自 {name}', { name: init.programName })
                : t('AI 解析')}
            </span>
          </div>
        </div>
        <div className="panel-actions">
          {domain === 'programming' && (
            <button
              className="icon-btn domain active"
              title={t('关闭编程模式，回到通用')}
              aria-pressed={true}
              disabled={busy || contextPending}
              onClick={() => void window.zhujie.panelSetDomain('general')}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8.5 7.5L4 12l4.5 4.5" />
                <path d="M15.5 7.5L20 12l-4.5 4.5" />
                <path d="M13.5 5l-3 14" />
              </svg>
            </button>
          )}
          {domain === 'programming' && (
            <>
              <button
                className={lightCheck ? 'icon-btn check active' : 'icon-btn check'}
                title={t('轻量检查（仅下一次提问）：先编译项目一次，再结合该问题回答')}
                aria-pressed={lightCheck}
                disabled={contextPending}
                onClick={() => void window.zhujie.panelSetLightCheck(!lightCheck)}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M13 2L4.5 13.5H11l-1 8.5 8.5-12H12l1-8z" />
                </svg>
              </button>
              <button
                className={fullProjectDiagnosis ? 'icon-btn scan active' : 'icon-btn scan'}
                title={t('全盘诊断（仅下一次提问）：编译并读取全部源码、配置和依赖后定位根因')}
                aria-pressed={fullProjectDiagnosis}
                disabled={contextPending}
                onClick={() =>
                  void window.zhujie.panelSetFullDiagnosis(!fullProjectDiagnosis)
                }
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="7" />
                  <circle cx="12" cy="12" r="2" />
                  <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                </svg>
              </button>
            </>
          )}
          <button
            className={depth === 'deep' ? 'icon-btn depth active' : 'icon-btn depth'}
            title={
              depth === 'deep'
                ? t('关闭增强理解，回到标准')
                : t('增强理解：扩大上下文，按六段式深解')
            }
            aria-pressed={depth === 'deep'}
            disabled={busy || contextPending}
            onClick={() => void window.zhujie.panelSetDepth(depth === 'deep' ? 'standard' : 'deep')}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
              <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" />
              <path d="M18.4 15.2l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2z" />
            </svg>
          </button>
          <select
            className="model-select"
            value={selectedValue}
            disabled={Boolean(diagnosisMessage)}
            onChange={(event) => {
              const [providerId, ...rest] = event.target.value.split('::')
              const nextModel = rest.join('::')
              if (providerId && nextModel) {
                void window.zhujie.panelSwitchModel({ providerId, model: nextModel })
              }
            }}
            title={t('切换模型（同时设为默认）')}
          >
            {!selectedValue && <option value="">{t('选择模型')}</option>}
            {groups.map((group) => (
              <optgroup key={group.providerId} label={group.name}>
                {group.models.map((item) => (
                  <option
                    key={`${group.providerId}::${item.name}`}
                    value={`${group.providerId}::${item.name}`}
                  >
                    {modelDisplayName(group.providerKey, item.name)}
                    {item.free || item.multiplier === 0
                      ? t('（免费）')
                      : item.multiplier != null
                        ? `（${formatUsageMultiplier(item.multiplier)}）`
                        : ''}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <button
            className={favorited ? 'icon-btn star active' : 'icon-btn star'}
            title={favorited ? t('取消收藏') : t('收藏当前问答')}
            disabled={!canFavorite || favoriteBusy}
            onClick={() => void toggleFavorite()}
          >
            <svg
              viewBox="0 0 24 24"
              fill={favorited ? 'currentColor' : 'none'}
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            >
              <path d="M12 3.2l2.7 5.5 6 .9-4.3 4.2 1 6-5.4-2.8-5.4 2.8 1-6-4.3-4.2 6-.9L12 3.2z" />
            </svg>
          </button>
          <button
            className={pinnedOpen ? 'icon-btn pin active' : 'icon-btn pin'}
            title={pinnedOpen ? t('取消钉住，点外部可关闭') : t('钉在当前屏幕上')}
            onClick={togglePin}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6z" />
              <path d="M12 14v7" />
            </svg>
          </button>
          <button
            className="icon-btn"
            title={
              mode === 'ask'
                ? t('提问模式请直接重新提问')
                : followUps.length > 0
                  ? t('重新生成注解（会清空追问）')
                  : t('重新生成注解')
            }
            disabled={mode === 'ask' || busy}
            onClick={() => void window.zhujie.panelRegenerate()}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 11a8 8 0 1 0-2.4 5.7" />
              <path d="M20 4v7h-7" />
            </svg>
          </button>
          <button className="icon-btn" title={copied ? t('已复制') : t('复制内容')} onClick={() => void copy()}>
            {copied ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12.5l4 4L19 7" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="9" width="10" height="10" rx="2" />
                <path d="M15 9V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
              </svg>
            )}
          </button>
          <button className="icon-btn close" title={t('关闭')} onClick={() => void window.zhujie.panelClose()}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </header>

      <div className="quote" title={init?.text ?? ''}>
        <div className="quote-label">
          {t('选中的文字')}
          {init?.contextPending ? (
            t(' · 正在读取上下文…')
          ) : init && init.contextChars > 0 ? (
            t(' · 已结合上下文')
          ) : init?.contextEnabled ? (
            <span title={t('当前应用没有向系统暴露可选文本，本次只发送选中文字')}>
              {' '}
              {t(' · 未读取到上下文')}
            </span>
          ) : (
            ''
          )}
        </div>
        <p>{init?.text ?? ''}</p>
        {init?.text && init.text.length > 120 && <div className="quote-fade" aria-hidden="true" />}
      </div>

      <div
        className="answer"
        ref={answerRef}
        onScroll={(event) => {
          const el = event.currentTarget
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36
        }}
      >
        {mode === 'ask' && initialStatus === 'idle' && followUps.length === 0 && (
          <div className="ask-hint">{t('在下面输入你的问题，AI 会结合这段文字回答。')}</div>
        )}

        {initialStatus !== 'idle' && (
          <div className="conversation-block">
            {initialStatus === 'waiting' && (
              <div className="skeleton" aria-label={t('正在生成注解')}>
                <span style={{ width: '62%' }} />
                <span style={{ width: '94%' }} />
                <span style={{ width: '88%' }} />
                <span style={{ width: '46%' }} />
              </div>
            )}
            {initialStatus === 'error' ? (
              <div className="error-card">
                <div className="error-title">{t('没能完成注解')}</div>
                <p>{initialError}</p>
                <div className="error-actions">
                  <button onClick={() => void window.zhujie.panelRegenerate()}>{t('重试')}</button>
                  <button className="ghost" onClick={() => void window.zhujie.panelOpenSettings()}>
                    {t('打开设置')}
                  </button>
                  <button className="ghost" onClick={() => void window.zhujie.panelClose()}>
                    {t('关闭')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <Markdown text={initialAnswer} />
                {initialStatus === 'streaming' && <span className="caret" aria-hidden="true" />}
                {initialMeta && <MetaLine meta={initialMeta} />}
              </>
            )}
          </div>
        )}

        {followUps.map((item, index) => (
          <div
            className={index === 0 && mode === 'ask' ? 'followup first' : 'followup'}
            key={item.id}
          >
            <div className="followup-question">
              <span>{t('你的问题')}</span>
              <p>{item.question}</p>
            </div>
            {item.status === 'waiting' && (
              <div className="skeleton" aria-label={t('正在回答')}>
                <span style={{ width: '58%' }} />
                <span style={{ width: '90%' }} />
                <span style={{ width: '72%' }} />
              </div>
            )}
            {item.status === 'error' ? (
              <div className="error-card">
                <div className="error-title">{t('没能完成回答')}</div>
                <p>{item.error}</p>
                <div className="error-actions">
                  <button onClick={() => retryFollowUp(item)}>{t('重试')}</button>
                  <button className="ghost" onClick={() => void window.zhujie.panelOpenSettings()}>
                    {t('打开设置')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <Markdown text={item.answer} />
                {item.status === 'streaming' && <span className="caret" aria-hidden="true" />}
                {item.meta && <MetaLine meta={item.meta} />}
              </>
            )}
          </div>
        ))}
      </div>

      <form
        className="ask-bar"
        onSubmit={(event) => {
          event.preventDefault()
          submitAsk()
        }}
      >
        <div className="ask-input-row">
          <textarea
            value={question}
            placeholder={placeholder}
            title={domain === 'programming' ? t('可直接粘贴完整报错栈，带文件路径和行号时定位更准确') : undefined}
            rows={2}
            onChange={(event) => setQuestion(event.target.value)}
            onCompositionStart={() => {
              composing.current = true
            }}
            onCompositionEnd={() => {
              composing.current = false
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey) return
              if (event.nativeEvent.isComposing || event.keyCode === 229) {
                event.preventDefault()
                return
              }
              event.preventDefault()
              submitAsk()
            }}
            disabled={!canAsk}
          />
          <button type="submit" disabled={!question.trim() || !canAsk}>
            {t('提问')}
          </button>
        </div>
      </form>

      <footer className="panel-foot">
        <span className={`live-dot ${busy ? 'on' : ''}`} aria-hidden="true" />
        <span>{footerStatus}</span>
        <span className="foot-spacer" />
        {favoriteError && <span className="quote-warn">{favoriteError}</span>}
        {lightModel && (
          <span
            className="model-hint"
            title={t('这是轻量模型，复杂提问建议在顶部切换到 qwen3.8-max、DeepSeek V4 Pro 等更强的模型')}
          >
            {t('轻量模型')}
          </span>
        )}
        {init && init.contextChars > 0 && <span className="context-badge">{t('结合上下文')}</span>}
        {domain === 'programming' && <span className="domain-badge">{t('编程')}</span>}
        {depth === 'deep' && <span className="depth-badge">{t('增强')}</span>}
        {pinnedOpen && <span className="pin-badge">{t('已钉住')}</span>}
        {init?.localOnly && <span className="local-badge">{t('仅本机')}</span>}
      </footer>
    </div>
  )
}
