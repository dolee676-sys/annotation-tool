import { useMemo, useState } from 'react'
import type { HistorySummary } from '../../../shared/types.ts'
import { formatCny } from '../../../shared/pricing.ts'
import { t } from '../i18n.ts'
import { fmtTime } from '../logic/display.ts'
import { sanitizeMarkdown } from '../logic/markdown.ts'

export function SummaryCard({ summary }: { summary: HistorySummary }): JSX.Element {
  const html = useMemo(() => sanitizeMarkdown(summary.summary), [summary.summary])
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