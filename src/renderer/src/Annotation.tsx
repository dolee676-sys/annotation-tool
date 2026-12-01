import { useEffect, useMemo, useRef, useState } from 'react'
import type { AnswerDepth, DomainMode, PanelDone, PanelInit, PanelMode } from '../../shared/types.ts'
import { translate, type Locale } from '../../shared/i18n.ts'
import { insertCardAt, shouldReplaceLastCard } from './logic/followUp.ts'
import {
  buildPanelCopy,
  groupModelOptions,
  isLightModel,
  panelAvailability,
  panelFooterStatus,
  panelPlaceholder
} from './logic/panelView.ts'
import { FollowUpBlock, InitialBlock } from './panel/PanelBlocks.tsx'
import { PanelHeader } from './panel/PanelHeader.tsx'
import { PanelFooter, PanelQuote } from './panel/PanelMeta.tsx'
import type { FollowUp, PanelStatus, ResetPayload } from './panel/types.ts'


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

export function Panel(): JSX.Element {
  const [init, setInit] = useState<PanelInit | null>(null)
  const [mode, setMode] = useState<PanelMode>('annotate')
  const [model, setModel] = useState('')
  const [depth, setDepth] = useState<AnswerDepth>('standard')
  const [domain, setDomain] = useState<DomainMode>('general')
  const [fullProjectDiagnosis, setFullProjectDiagnosis] = useState(false)
  const [lightCheck, setLightCheck] = useState(false)
  const [initialAnswer, setInitialAnswer] = useState('')
  const [initialStatus, setInitialStatus] = useState<PanelStatus>('waiting')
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

  const groups = useMemo(
    () => groupModelOptions(init?.options ?? [], locale),
    [init, locale]
  )

  const current =
    init?.options.find((o) => o.providerId === init.providerId && o.model === model) ?? null
  const selectedValue = current ? `${current.providerId}::${current.model}` : ''
  const lightModel = isLightModel(current)
  const contextPending = Boolean(init?.contextPending)
  const panelState = {
    mode,
    diagnosisMessage,
    initialStatus,
    followUps,
    contextPending
  }
  const { busy, canAsk, canFavorite } = panelAvailability(panelState)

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
  const copy = async (): Promise<void> => {
    const parts = buildPanelCopy(initialAnswer, followUps, t)
    await window.zhujie.writeClipboard(parts || init?.text || '')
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

  const placeholder = panelPlaceholder(panelState, t)
  const footerStatus = panelFooterStatus(panelState, t)

  return (
    <div className="panel">
      <PanelHeader
        mode={mode}
        source={
          init?.programName
            ? t('来自 {name}', { name: init.programName })
            : t('AI 解析')
        }
        domain={domain}
        lightCheck={lightCheck}
        fullProjectDiagnosis={fullProjectDiagnosis}
        selectedValue={selectedValue}
        groups={groups}
        favorited={favorited}
        favoriteBusy={favoriteBusy}
        canFavorite={canFavorite}
        pinnedOpen={pinnedOpen}
        copied={copied}
        followUpsCount={followUps.length}
        t={t}
        actionsDisabled={busy || contextPending}
        contextPending={contextPending}
        diagnosisActive={Boolean(diagnosisMessage)}
        onSetDomain={(next) => void window.zhujie.panelSetDomain(next)}
        onSetLightCheck={(enabled) => void window.zhujie.panelSetLightCheck(enabled)}
        onSetFullDiagnosis={(enabled) => void window.zhujie.panelSetFullDiagnosis(enabled)}
        onSwitchModel={(providerId, nextModel) =>
          void window.zhujie.panelSwitchModel({ providerId, model: nextModel })
        }
        onToggleFavorite={() => void toggleFavorite()}
        onTogglePin={togglePin}
        onRegenerate={() => void window.zhujie.panelRegenerate()}
        onCopy={() => void copy()}
        onClose={() => void window.zhujie.panelClose()}
      />
      <PanelQuote init={init} t={t} />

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

        <InitialBlock
          status={initialStatus}
          answer={initialAnswer}
          error={initialError}
          meta={initialMeta}
          t={t}
          onRetry={() => void window.zhujie.panelRegenerate()}
          onSettings={() => void window.zhujie.panelOpenSettings()}
          onClose={() => void window.zhujie.panelClose()}
        />

        {followUps.map((item, index) => (
          <FollowUpBlock
            key={item.id}
            item={item}
            first={index === 0 && mode === 'ask'}
            t={t}
            onRetry={retryFollowUp}
            onSettings={() => void window.zhujie.panelOpenSettings()}
          />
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

      <PanelFooter
        busy={busy}
        footerStatus={footerStatus}
        favoriteError={favoriteError}
        lightModel={lightModel}
        contextChars={init?.contextChars ?? 0}
        domain={domain}
        pinnedOpen={pinnedOpen}
        localOnly={Boolean(init?.localOnly)}
        t={t}
      />
    </div>
  )
}
