import DOMPurify from 'dompurify'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import type {
  AppState,
  FavoriteRecord,
  HistoryRecord,
  HistorySummary,
  SettingsPatch
} from '../../../shared/types'
import { HISTORY_KEEP_RECENT, HISTORY_LIMIT } from '../../../shared/types'
import { formatCny } from '../../../shared/pricing'
import { t } from '../i18n'
import type { Tab } from '../hooks/useAppState'
import { useActivationEffect } from '../hooks/useActivationEffect'
import { SummaryCard } from '../components/SummaryCard'
import { historyThreadKey, readableError } from '../logic/format'
import { fmtTime } from '../logic/display'
import { marked } from '../logic/markdown'

interface CompressState {
  busy: boolean
  done: number
  total: number
  message: string
  error?: string
}

interface HistoryThread {
  key: string
  items: HistoryRecord[]
  latest: HistoryRecord
}

interface HistoryTabProps {
  active: boolean
  tabRef: MutableRefObject<Tab>
  state: AppState
  patch: (next: SettingsPatch, note?: string) => Promise<void>
  flash: (message: string) => void
  favorites: FavoriteRecord[] | null
  loadFavorites: () => Promise<void>
  refreshUsage: () => Promise<void>
}

export function HistoryTab({
  active,
  tabRef,
  state,
  patch,
  flash,
  favorites,
  loadFavorites,
  refreshUsage
}: HistoryTabProps): JSX.Element | null {
  const [historyItems, setHistoryItems] = useState<HistoryRecord[] | null>(null)
  const [historyError, setHistoryError] = useState('')
  const [historyQuery, setHistoryQuery] = useState('')
  const [selectedHistoryId, setSelectedHistoryId] = useState('')
  const [summaries, setSummaries] = useState<HistorySummary[]>([])
  const [compressState, setCompressState] = useState<CompressState | null>(null)
  const historyDirty = useRef(false)

  const loadHistory = useCallback(async () => {
    try {
      const [items, nextSummaries] = await Promise.all([
        window.zhujie.listHistory(),
        window.zhujie.listHistorySummaries()
      ])
      setHistoryItems(items)
      setSummaries(nextSummaries)
      setHistoryError('')
      setSelectedHistoryId((prev) => (items.some((item) => item.id === prev) ? prev : items[0]?.id ?? ''))
    } catch (error) {
      setHistoryError(readableError(error))
    }
  }, [])

  useActivationEffect(active, () => {
    if (historyItems === null) void loadHistory()
  }, [historyItems, loadHistory])

  useEffect(
    () =>
      window.zhujie.on('history:changed', () => {
        if (tabRef.current === 'history' && !document.hidden) void loadHistory()
        else historyDirty.current = true
      }),
    [loadHistory]
  )

  useActivationEffect(active, () => {
    if (historyDirty.current) {
      historyDirty.current = false
      void loadHistory()
    }
  }, [loadHistory])

  useEffect(
    () =>
      window.zhujie.on('history:compress-progress', (progress) => {
        setCompressState({
          busy: true,
          done: progress.done,
          total: progress.total,
          message: progress.message
        })
      }),
    []
  )

  const historyThreads = useMemo<HistoryThread[]>(() => {
    const map = new Map<string, HistoryRecord[]>()
    for (const record of historyItems ?? []) {
      const key = historyThreadKey(record)
      const list = map.get(key)
      if (list) list.push(record)
      else map.set(key, [record])
    }
    return Array.from(map.entries())
      .map(([key, items]) => {
        const sorted = [...items].sort((a, b) => a.ts - b.ts)
        return { key, items: sorted, latest: sorted[sorted.length - 1] }
      })
      .sort((a, b) => b.latest.ts - a.latest.ts)
  }, [historyItems])

  const filteredThreads = useMemo(() => {
    const query = historyQuery.trim().toLowerCase()
    if (!query) return historyThreads
    return historyThreads.filter((thread) =>
      thread.items.some(
        (record) =>
          record.text.toLowerCase().includes(query) ||
          (record.question ?? '').toLowerCase().includes(query) ||
          record.answer.toLowerCase().includes(query) ||
          record.programName.toLowerCase().includes(query) ||
          record.model.toLowerCase().includes(query)
      )
    )
  }, [historyThreads, historyQuery])

  const selectedThread = useMemo(
    () =>
      filteredThreads.find((thread) => thread.items.some((record) => record.id === selectedHistoryId)) ??
      filteredThreads[0] ??
      null,
    [filteredThreads, selectedHistoryId]
  )

  const removeHistory = async (id: string): Promise<void> => {
    try {
      const items = await window.zhujie.deleteHistory(id)
      setHistoryItems(items)
      setSelectedHistoryId(items[0]?.id ?? '')
      flash(t('历史记录已删除'))
    } catch (error) {
      flash(readableError(error))
    }
  }

  const clearHistory = async (): Promise<void> => {
    if (!window.confirm(t('清空全部历史记录和综合摘要？此操作不可恢复。'))) return
    try {
      await window.zhujie.clearHistory()
      await loadHistory()
      setSelectedHistoryId('')
      flash(t('历史记录已清空'))
    } catch (error) {
      flash(readableError(error))
    }
  }

  const copyHistoryThread = async (thread: HistoryThread): Promise<void> => {
    const parts = thread.items.map((record) =>
      record.question
        ? t('问：{question}\n答：{answer}', {
            question: record.question,
            answer: record.answer
          })
        : record.answer
    )
    await window.zhujie.writeClipboard(parts.join('\n\n---\n\n'))
    flash(t('已复制完整对话'))
  }

  const toggleHistoryFavorite = async (record: HistoryRecord): Promise<void> => {
    try {
      const result = await window.zhujie.toggleHistoryFavorite(record.id)
      if (!result.ok) {
        flash(result.error ?? t('收藏失败'))
        return
      }
      await loadFavorites()
      flash(result.favorited ? t('已收藏这条问答') : t('已取消收藏'))
    } catch (error) {
      flash(readableError(error))
    }
  }

  const compressHistory = async (): Promise<void> => {
    const count = historyItems?.length ?? 0
    if (count < HISTORY_LIMIT) return
    const compressible = count - HISTORY_KEEP_RECENT
    const confirmed = window.confirm(
      t('历史记录已有 {count} 条。\n\n将把最早的 {old} 条压缩成一份综合摘要，保留最近 {keep} 条原文。\n\n旧记录会被删除且不可恢复，建议先备份 history.jsonl。压缩会调用 AI，可能产生费用并需要一点时间。继续吗？', {
        count,
        old: compressible,
        keep: HISTORY_KEEP_RECENT
      })
    )
    if (!confirmed) return
    setCompressState({
      busy: true,
      done: 0,
      total: compressible,
      message: t('正在准备历史记录…')
    })
    try {
      const result = await window.zhujie.compressHistory()
      if (!result.ok) {
        setCompressState({
          busy: false,
          done: 0,
          total: compressible,
          message: '',
          error: result.error ?? t('压缩失败')
        })
        return
      }
      setCompressState(null)
      await loadHistory()
      await refreshUsage()
      flash(
        t('已压缩 {compressed} 条，保留最近 {kept} 条', {
          compressed: result.compressed,
          kept: result.kept
        })
      )
    } catch (error) {
      setCompressState({
        busy: false,
        done: 0,
        total: compressible,
        message: '',
        error: readableError(error)
      })
    }
  }

  if (!active) return null
  const settings = state.settings
  return (
    <section className="section">
      <header className="section-head">
        <div>
          <h1>{t('历史记录')}</h1>
          <p>
            {t('注解和提问都会保存在本机，最多保留 {count} 条；满了可以压缩成综合摘要。', {
              count: HISTORY_LIMIT
            })}
          </p>
        </div>
        <button
          className="ghost danger"
          disabled={!historyItems?.length}
          onClick={() => void clearHistory()}
        >
          {t('清空记录')}
        </button>
      </header>

      {historyItems && historyItems.length >= HISTORY_LIMIT && (
        <div className="notice-card">
          <div>
            <strong>{t('历史已满 {count} 条', { count: HISTORY_LIMIT })}</strong>
            <p>
              {t('可以把最早的 {old} 条压缩成一份综合摘要，保留最近 {keep} 条。压缩会调用当前模型，可能需要一点时间并产生费用。', {
                old: HISTORY_LIMIT - HISTORY_KEEP_RECENT,
                keep: HISTORY_KEEP_RECENT
              })}
            </p>
          </div>
          <button
            className="primary"
            disabled={compressState?.busy}
            onClick={() => void compressHistory()}
          >
            {compressState?.busy ? t('压缩中…') : t('压缩旧记录')}
          </button>
        </div>
      )}

      {compressState?.busy && (
        <div className="compress-status">
          <div className="compress-bar">
            <span
              style={{
                width: `${Math.min(
                  100,
                  Math.round((compressState.done / Math.max(1, compressState.total)) * 100)
                )}%`
              }}
            />
          </div>
          <span>{compressState.message}</span>
        </div>
      )}
      {compressState?.error && <p className="test-error">{compressState.error}</p>}

      {summaries.length > 0 && (
        <div className="summary-list">
          <div className="summary-list-head">
            <strong>{t('综合摘要')}</strong>
            <span className="muted">{t('旧记录压缩后会保留在这里')}</span>
          </div>
          {summaries.map((summary) => (
            <SummaryCard key={summary.id} summary={summary} />
          ))}
        </div>
      )}

      <div className="history-toolbar">
        <input
          value={historyQuery}
          placeholder={t('搜索选中的文字、问题、回答或应用')}
          onChange={(event) => setHistoryQuery(event.target.value)}
        />
        <span className="muted">{t('共 {count} 条', { count: historyItems?.length ?? 0 })}</span>
        <label
          className="history-toggle"
          title={t('关闭后新的注解/提问不再写入历史，已有记录保留')}
        >
          <input
            type="checkbox"
            checked={settings.historyEnabled}
            onChange={(event) => void patch({ historyEnabled: event.target.checked })}
          />
          {t('记录新历史')}
        </label>
      </div>

      {historyError ? (
        <div className="panel-card empty tall">
          <p className="test-error">{t('历史记录加载失败：{error}', { error: historyError })}</p>
          <button className="ghost" onClick={() => void loadHistory()}>
            {t('重试')}
          </button>
        </div>
      ) : !historyItems ? (
        <div className="panel-card empty tall">{t('正在加载历史记录…')}</div>
      ) : historyItems.length === 0 ? (
        <div className="panel-card empty tall">
          {t('还没有历史记录。选中文字做一次注解或提问后，这里会出现记录。')}
        </div>
      ) : filteredThreads.length === 0 ? (
        <div className="panel-card empty tall">
          {t('没有匹配的记录，换个关键词试试。')}
        </div>
      ) : (
        <div className="history-layout">
          <div className="history-list">
            {filteredThreads.map((thread) => (
              <button
                key={thread.key}
                className={
                  selectedThread?.key === thread.key ? 'history-item active' : 'history-item'
                }
                onClick={() => setSelectedHistoryId(thread.latest.id)}
              >
                <div className="history-item-top">
                  <span
                    className={
                      thread.latest.mode === 'ask' ? 'history-mode ask' : 'history-mode'
                    }
                  >
                    {thread.latest.mode === 'ask' ? t('提问') : t('注解')}
                  </span>
                  <span className="muted">{fmtTime(thread.latest.ts)}</span>
                </div>
                <div className="history-snippet">
                  {thread.latest.question || thread.latest.text}
                </div>
                <div className="history-meta">
                  {thread.latest.programName} · {thread.latest.model}
                  {thread.items.length > 1
                    ? ` · ${t('{count} 轮问答', { count: thread.items.length })}`
                    : ''}
                </div>
              </button>
            ))}
          </div>

          {selectedThread && (
            <div className="history-detail">
              <div className="history-detail-head">
                <div>
                  <strong>
                    {t('连续对话 · {count} 轮', { count: selectedThread.items.length })}
                  </strong>
                  <span className="muted">
                    {fmtTime(selectedThread.latest.ts)} ·{' '}
                    {selectedThread.latest.programName} · {selectedThread.latest.model}
                  </span>
                </div>
                <div className="history-actions">
                  <button
                    className="link"
                    onClick={() => void copyHistoryThread(selectedThread)}
                  >
                    {t('复制完整对话')}
                  </button>
                </div>
              </div>

              {!selectedThread.items.some((record) => record.mode === 'annotate') && (
                <div className="history-quote">{selectedThread.latest.text}</div>
              )}

              {selectedThread.items.map((record) => {
                const favorited = Boolean(
                  favorites?.some((item) => item.turnId === record.id)
                )
                return (
                  <div className="history-thread-turn" key={record.id}>
                    <div className="history-thread-head">
                      <span
                        className={
                          record.mode === 'ask' ? 'history-mode ask' : 'history-mode'
                        }
                      >
                        {record.mode === 'ask' ? t('追问') : t('注解')}
                      </span>
                      <span className="muted">{fmtTime(record.ts)}</span>
                      <span className="foot-spacer" />
                      <div className="history-actions">
                        <button
                          className="link"
                          onClick={() => void toggleHistoryFavorite(record)}
                        >
                          {favorited ? t('已收藏') : t('收藏')}
                        </button>
                        <button
                          className="link danger"
                          onClick={() => void removeHistory(record.id)}
                        >
                          {t('删除')}
                        </button>
                      </div>
                    </div>
                    {record.mode === 'annotate' && (
                      <div className="history-quote">{record.text}</div>
                    )}
                    {record.mode === 'ask' && (
                      <div className="asked-question">
                        <span>{t('你的问题')}</span>
                        <p>{record.question}</p>
                      </div>
                    )}
                    <div
                      className="history-answer markdown"
                      dangerouslySetInnerHTML={{
                        __html: DOMPurify.sanitize(marked.parse(record.answer) as string)
                      }}
                    />
                    <div className="history-foot">
                      {record.totalTokens.toLocaleString()} tokens ·{' '}
                      {formatCny(record.cost)}
                      {record.contextChars
                        ? ` · ${t('结合上下文 {count} 字', { count: record.contextChars })}`
                        : ''}
                      {record.depth === 'deep'
                        ? ` · ${t('增强')}`
                        : record.depth === 'brief'
                          ? ` · ${t('简明')}`
                          : ''}
                      {record.domain === 'programming' ? ` · ${t('编程')}` : ''}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </section>
  )
}