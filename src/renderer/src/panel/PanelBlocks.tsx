import { useMemo } from 'react'
import type { PanelDone } from '../../../shared/types.ts'
import { formatCny } from '../../../shared/pricing.ts'
import { sanitizeMarkdown } from '../logic/markdown.ts'
import type { FollowUp, PanelStatus } from './types.ts'

export function Markdown({ text }: { text: string }): JSX.Element {
  const html = useMemo(() => (text ? sanitizeMarkdown(text) : ''), [text])
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
}

export function MetaLine({ meta }: { meta: PanelDone }): JSX.Element {
  return (
    <>
      <div className="block-meta">
        {meta.usage.estimated ? '≈' : ''}
        {meta.usage.totalTokens.toLocaleString()} tokens · {formatCny(meta.cost)} ·{' '}
        {Math.max(1, Math.round(meta.latencyMs / 100) / 10)}s
      </div>
      {meta.notice ? <div className="block-notice">{meta.notice}</div> : null}
    </>
  )
}

export function Skeleton({ label, widths }: { label: string; widths: number[] }): JSX.Element {
  return (
    <div className="skeleton" aria-label={label}>
      {widths.map((width, index) => (
        <span key={index} style={{ width: `${width}%` }} />
      ))}
    </div>
  )
}

interface InitialBlockProps {
  status: PanelStatus
  answer: string
  error: string
  meta: PanelDone | null
  t: (key: string) => string
  onRetry: () => void
  onSettings: () => void
  onClose: () => void
}

export function InitialBlock({
  status,
  answer,
  error,
  meta,
  t,
  onRetry,
  onSettings,
  onClose
}: InitialBlockProps): JSX.Element | null {
  if (status === 'idle') return null
  return (
    <div className="conversation-block">
      {status === 'waiting' && (
        <Skeleton label={t('正在生成注解')} widths={[62, 94, 88, 46]} />
      )}
      {status === 'error' ? (
        <div className="error-card">
          <div className="error-title">{t('没能完成注解')}</div>
          <p>{error}</p>
          <div className="error-actions">
            <button onClick={onRetry}>{t('重试')}</button>
            <button className="ghost" onClick={onSettings}>
              {t('打开设置')}
            </button>
            <button className="ghost" onClick={onClose}>
              {t('关闭')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <Markdown text={answer} />
          {status === 'streaming' && <span className="caret" aria-hidden="true" />}
          {meta && <MetaLine meta={meta} />}
        </>
      )}
    </div>
  )
}

interface FollowUpBlockProps {
  item: FollowUp
  first: boolean
  t: (key: string) => string
  onRetry: (item: FollowUp) => void
  onSettings: () => void
}

export function FollowUpBlock({
  item,
  first,
  t,
  onRetry,
  onSettings
}: FollowUpBlockProps): JSX.Element {
  return (
    <div className={first ? 'followup first' : 'followup'}>
      <div className="followup-question">
        <span>{t('你的问题')}</span>
        <p>{item.question}</p>
      </div>
      {item.status === 'waiting' && (
        <Skeleton label={t('正在回答')} widths={[58, 90, 72]} />
      )}
      {item.status === 'error' ? (
        <div className="error-card">
          <div className="error-title">{t('没能完成回答')}</div>
          <p>{item.error}</p>
          <div className="error-actions">
            <button onClick={() => onRetry(item)}>{t('重试')}</button>
            <button className="ghost" onClick={onSettings}>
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
  )
}
