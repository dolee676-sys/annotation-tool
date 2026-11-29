import DOMPurify from 'dompurify'
import { marked } from '../logic/markdown'
import { useMemo, useState } from 'react'
import type { HistorySummary } from '../../../shared/types'
import { formatCny } from '../../../shared/pricing'
import { t } from '../i18n'
import { fmtTime } from '../logic/display'

export function SummaryCard({ summary }: { summary: HistorySummary }): JSX.Element {
  const html = useMemo(
    () => DOMPurify.sanitize(marked.parse(summary.summary) as string),
    [summary.summary]
  )
  const [copied, setCopied] = useState(false)

  const copy = async (): Promise<void> => {
    await window.zhujie.writeClipboard(summary.summary)
    setCopied(true)
    setTimeout(() => setCopied(false), 1400)
  }

  return (
    <details className="summary-card" open>
      <summary>
        <span className="history-mode summary">{t('综合')}</span>
        <span className="summary-title">{t('{count} 条记录', { count: summary.sourceCount })}</span>
        <span className="summary-meta">
          {fmtTime(summary.fromTs)} – {fmtTime(summary.toTs)} · {summary.model}
        </span>
      </summary>
      <div className="summary-body markdown" dangerouslySetInnerHTML={{ __html: html }} />
      <div className="summary-foot">
        <span>
          {summary.providerName} · {summary.totalTokens.toLocaleString()} tokens ·{' '}
          {formatCny(summary.cost)}
        </span>
        <button className="link" onClick={() => void copy()}>
          {copied ? t('已复制') : t('复制摘要')}
        </button>
      </div>
    </details>
  )
}