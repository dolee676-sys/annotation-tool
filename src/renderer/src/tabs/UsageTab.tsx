import { useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { UsageSummary } from '../../../shared/types.ts'
import { formatCny } from '../../../shared/pricing.ts'
import { t } from '../i18n.ts'
import { readableError } from '../logic/format.ts'
import { fmtNum, fmtTime } from '../logic/display.ts'

interface UsageTabProps {
  active: boolean
  usage: UsageSummary | null
  usageError: string
  setUsage: Dispatch<SetStateAction<UsageSummary | null>>
  refreshUsage: () => Promise<void>
  flash: (message: string) => void
}

export function UsageTab({
  active,
  usage,
  usageError,
  setUsage,
  refreshUsage,
  flash
}: UsageTabProps): JSX.Element | null {
  const [hoverDay, setHoverDay] = useState<string | null>(null)
  const clearUsage = async (): Promise<void> => {
    if (!window.confirm(t('确定清空本机用量记录？此操作不可恢复。'))) return
    try {
      setUsage(await window.zhujie.clearUsage())
      flash(t('用量记录已清空'))
    } catch (error) {
      flash(readableError(error))
    }
  }

  if (!active) return null
  return (
    <section className="section">
      <header className="section-head">
        <div>
          <h1>{t('用量统计')}</h1>
          <p>{t('记录每次注解/提问的模型、token、费用与耗时，数据只写在本机。')}</p>
        </div>
        <div className="head-actions">
          <button
            className="ghost"
            onClick={() => void refreshUsage()}
          >
            {t('刷新')}
          </button>
          <button className="ghost danger" onClick={() => void clearUsage()}>
            {t('清空记录')}
          </button>
        </div>
      </header>

      {usageError ? (
        <div className="panel-card empty tall">
          <p className="test-error">{t('用量加载失败：{error}', { error: usageError })}</p>
          <button className="ghost" onClick={() => void refreshUsage()}>
            {t('重试')}
          </button>
        </div>
      ) : !usage ? (
        <div className="panel-card empty tall">{t('正在加载用量…')}</div>
      ) : usage.total.requests === 0 ? (
        <div className="panel-card empty tall">
          {t('还没有用量。选中一段文字、点开「注解」后，这里会按模型和应用记录 token。')}
        </div>
      ) : (
        <>
          <div className="stat-grid">
            <div className="stat">
              <span>{t('今日 tokens')}</span>
              <strong>{fmtNum(usage.today.tokens)}</strong>
              <small>
                {t('{count} 次', { count: usage.today.requests })} ·{' '}
                {formatCny(usage.today.cost)}
              </small>
            </div>
            <div className="stat">
              <span>{t('累计 tokens')}</span>
              <strong>{fmtNum(usage.total.tokens)}</strong>
              <small>
                {t('{count} 次', { count: usage.total.requests })} ·{' '}
                {formatCny(usage.total.cost)}
              </small>
            </div>
            <div className="stat">
              <span>{t('累计花费')}</span>
              <strong>{formatCny(usage.total.cost)}</strong>
              <small>{t('人民币估算')}</small>
            </div>
            <div className="stat">
              <span>{t('平均耗时')}</span>
              <strong>{(usage.avgLatencyMs / 1000).toFixed(1)}s</strong>
              <small>{t('仅统计成功请求')}</small>
            </div>
            <div className="stat">
              <span>{t('使用模型')}</span>
              <strong>{usage.byModel.length}</strong>
              <small>{t('覆盖 {count} 个应用', { count: usage.byApp.length })}</small>
            </div>
          </div>

          <div className="panel-card">
            <div className="card-head">
              <h2>{t('近 14 天')}</h2>
              <span className="muted">{t('tokens / 天')}</span>
            </div>
            <div className="chart">
              {(() => {
                const max = Math.max(1, ...usage.byDay.map((d) => d.tokens))
                return usage.byDay.map((day) => (
                  <div
                    className="chart-col"
                    key={day.date}
                    title={`${day.date} · ${fmtNum(day.tokens)} tokens · ${formatCny(day.cost)}`}
                    onMouseEnter={() => setHoverDay(day.date)}
                    onMouseLeave={() => setHoverDay(null)}
                  >
                    {hoverDay === day.date && (
                      <div className="chart-tooltip" role="tooltip">
                        <strong>{day.date}</strong>
                        <span>{t('花费')} {formatCny(day.cost)}</span>
                        <span>{fmtNum(day.tokens)} tokens · {t('{count} 次', { count: day.requests })}</span>
                      </div>
                    )}
                    <div className="chart-bar-wrap">
                      <div
                        className="chart-bar"
                        style={{ height: `${Math.max(day.tokens > 0 ? 6 : 1, (day.tokens / max) * 100)}%` }}
                      />
                    </div>
                    <span>{day.date.slice(5)}</span>
                  </div>
                ))
              })()}
            </div>
          </div>

          <div className="two-col">
            <div className="panel-card">
              <div className="card-head">
                <h2>{t('按模型')}</h2>
              </div>
              <table className="data-table numeric-3">
                <thead>
                  <tr>
                    <th>{t('模型')}</th>
                    <th>{t('次数')}</th>
                    <th>tokens</th>
                    <th>{t('花费')}</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.byModel.map((bucket) => (
                    <tr key={bucket.key}>
                      <td className="mono">{bucket.key}</td>
                      <td>{bucket.requests}</td>
                      <td>{fmtNum(bucket.tokens)}</td>
                      <td>{formatCny(bucket.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="panel-card">
              <div className="card-head">
                <h2>{t('按应用')}</h2>
              </div>
              <table className="data-table numeric-3">
                <thead>
                  <tr>
                    <th>{t('应用')}</th>
                    <th>{t('次数')}</th>
                    <th>tokens</th>
                    <th>{t('花费')}</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.byApp.slice(0, 8).map((bucket) => (
                    <tr key={bucket.key}>
                      <td>{bucket.key}</td>
                      <td>{bucket.requests}</td>
                      <td>{fmtNum(bucket.tokens)}</td>
                      <td>{formatCny(bucket.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel-card">
            <div className="card-head">
              <h2>{t('最近记录')}</h2>
              <span className="muted">{t('最多显示 50 条')}</span>
            </div>
            <table className="data-table recent-table">
              <thead>
                <tr>
                  <th>{t('时间')}</th>
                  <th>{t('应用')}</th>
                  <th>{t('模型')}</th>
                  <th>tokens</th>
                  <th>{t('花费')}</th>
                  <th>{t('耗时')}</th>
                  <th>{t('状态')}</th>
                </tr>
              </thead>
              <tbody>
                {usage.recent.map((record) => (
                  <tr key={record.id} title={record.error ?? ''}>
                    <td>{fmtTime(record.ts)}</td>
                    <td>{record.programName}</td>
                    <td className="mono">{record.model}</td>
                    <td>
                      {record.estimated ? '≈' : ''}
                      {fmtNum(record.totalTokens)}
                    </td>
                    <td>{formatCny(record.cost ?? 0)}</td>
                    <td>{Math.round(record.latencyMs)}ms</td>
                    <td>
                      <span className={record.ok ? 'status ok' : 'status bad'}>
                        {record.ok ? t('成功') : t('失败')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="hint">
              {t('费用按内置价目估算（人民币），本机模型为 0；自定义接口可在「高级」里填写输入/输出价格。')}
            </p>
          </div>
        </>
      )}
    </section>
  )
}