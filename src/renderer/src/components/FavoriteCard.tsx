import DOMPurify from 'dompurify'
import { marked } from '../logic/markdown'
import { useMemo, useState } from 'react'
import type { FavoriteRecord } from '../../../shared/types'
import { formatCny } from '../../../shared/pricing'
import { t } from '../i18n'
import { fmtTime } from '../logic/display'

export function FavoriteCard({
  favorite,
  onDelete
}: {
  favorite: FavoriteRecord
  onDelete: () => void
}): JSX.Element {
  const turns = useMemo(
    () =>
      favorite.thread?.length
        ? favorite.thread
        : [{ question: favorite.question, answer: favorite.answer, text: favorite.text }],
    [favorite]
  )
  const renderedTurns = useMemo(
    () =>
      turns.map((turn) => ({
        ...turn,
        html: DOMPurify.sanitize(marked.parse(turn.answer) as string)
      })),
    [turns]
  )
  const [copied, setCopied] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const copy = async (): Promise<void> => {
    const text = turns
      .map((turn) =>
        turn.question
          ? t('问：{question}\n答：{answer}', { question: turn.question, answer: turn.answer })
          : turn.answer
      )
      .join('\n\n---\n\n')
    await window.zhujie.writeClipboard(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1400)
  }

  const fallback = (favorite.question || favorite.text || '').replace(/\s+/g, ' ').trim()
  const title = favorite.title || fallback.slice(0, 40) || t('收藏')

  return (
    <article className="favorite-card">
      <button
        className="favorite-title-row"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
      >
        <span className={favorite.mode === 'ask' ? 'history-mode ask' : 'history-mode'}>
          {favorite.mode === 'ask' ? t('提问') : t('注解')}
        </span>
        <span className="favorite-title">{title}</span>
        <span className="favorite-chevron">{expanded ? t('收起') : t('展开')}</span>
      </button>
      <div className="favorite-meta muted">
        {fmtTime(favorite.ts)} · {favorite.programName} · {favorite.model}
        <span className="favorite-spacer" />
        <button className="link danger" onClick={onDelete}>
          {t('删除')}
        </button>
      </div>
      {expanded && (
        <>
          {renderedTurns.map((turn, index) => (
            <div className="favorite-turn" key={`${index}-${turn.question ?? turn.answer.slice(0, 24)}`}>
              <div className="favorite-question">
                <span>{turn.question ? t('你的问题') : t('选中的文字')}</span>
                <p>{turn.question || turn.text}</p>
              </div>
              <div className="favorite-answer markdown" dangerouslySetInnerHTML={{ __html: turn.html }} />
            </div>
          ))}
          <div className="favorite-foot">
            {favorite.totalTokens.toLocaleString()} tokens · {formatCny(favorite.cost)}
            {favorite.contextChars
              ? ` · ${t('结合上下文 {count} 字', { count: favorite.contextChars })}`
              : ''}
            {favorite.depth === 'deep'
              ? ` · ${t('增强')}`
              : favorite.depth === 'brief'
                ? ` · ${t('简明')}`
                : ''}
            {favorite.domain === 'programming' ? ` · ${t('编程')}` : ''}
            <span className="favorite-spacer" />
            <button className="link" onClick={() => void copy()}>
              {copied ? t('已复制') : turns.length > 1 ? t('复制对话') : t('复制回答')}
            </button>
          </div>
        </>
      )}
    </article>
  )
}