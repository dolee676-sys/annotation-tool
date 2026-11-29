import { useEffect, useState } from 'react'
import type { AppState, SettingsPatch } from '../../../shared/types'
import { DEFAULT_PROMPT, DEFAULT_PROMPT_EN } from '../../../shared/types'
import { ANSWER_DEPTHS } from '../../../shared/settingsSchema'
import { t } from '../i18n'
import { promptForLocale } from '../logic/format'

interface PromptTabProps {
  active: boolean
  state: AppState
  patch: (next: SettingsPatch, note?: string) => Promise<void>
  flash: (message: string) => void
}

export function PromptTab({ active, state, patch, flash }: PromptTabProps): JSX.Element | null {
  const [promptDraft, setPromptDraft] = useState('')
  const [promptDirty, setPromptDirty] = useState(false)

  useEffect(() => {
    if (state && !promptDirty) setPromptDraft(promptForLocale(state.settings.prompt, state.locale))
  }, [state, promptDirty])

  const savePrompt = async (): Promise<void> => {
    if (!promptDraft.trim()) {
      flash(t('提示词不能为空'))
      return
    }
    await patch({ prompt: promptDraft }, t('提示词已保存'))
    setPromptDirty(false)
  }

  if (!active) return null
  const settings = state.settings
  return (
    <section className="section">
      <header className="section-head">
        <div>
          <h1>{t('注解提示词')}</h1>
          <p>{t('作为系统提示词发送给模型；选中的文字会作为用户消息附在后面。')}</p>
        </div>
      </header>

      <div className="notice-card">
        <div>
          <strong>{t('回答顺序（应用强制执行）')}</strong>
          <p>{t('回答顺序由应用按「词 / 问题 / 段落」自动决定，旧提示词不会改变这个顺序；点「恢复默认」可换成简洁模板，模板只保留你的风格偏好。')}</p>
        </div>
        <button
          className="ghost"
          onClick={() => {
            setPromptDraft(state.locale === 'en-US' ? DEFAULT_PROMPT_EN : DEFAULT_PROMPT)
            setPromptDirty(true)
          }}
        >
          {t('套用模板')}
        </button>
      </div>

      <div className="panel-card">
        <div className="card-head">
          <h2>{t('解释深度')}</h2>
          <span className="muted">{t('默认用于新的注解和提问')}</span>
        </div>
        <p className="muted">
          {t('增强模式会读取更大范围的上下文（需开启「结合上下文」），并按「结论 → 语境 → 背景 → 作用 → 易误点 → 文中依据」讲解；更慢，也更费 token。面板上可随时一键切换当前会话。')}
        </p>
        <div className="depth-options">
          {ANSWER_DEPTHS.map((value) => (
            <button
              key={value}
              className={
                settings.answerDepth === value ? 'depth-option active' : 'depth-option'
              }
              aria-pressed={settings.answerDepth === value}
              onClick={() => void patch({ answerDepth: value })}
            >
              <strong>
                {value === 'brief' ? t('简明') : value === 'standard' ? t('标准') : t('增强')}
              </strong>
              <span>
                {value === 'brief'
                  ? t('只给结论和关键解释，约 150 字。')
                  : value === 'standard'
                    ? t('词义 → 语境 → 作用，约 300 字。')
                    : t('扩大上下文，六段式深解，约 500–800 字。')}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="panel-card">
        <div className="card-head">
          <h2>{t('系统提示词')}</h2>
          <span className="muted">{t('{count} 字', { count: promptDraft.length })}</span>
        </div>
        <textarea
          className="prompt-box"
          value={promptDraft}
          onChange={(event) => {
            setPromptDraft(event.target.value)
            setPromptDirty(true)
          }}
          spellCheck={false}
        />
        <div className="prompt-foot">
          <span className="muted">
            {t('建议保留 Markdown 约束；字数上限只影响简明/标准模式，「增强」会自动放开。')}
          </span>
          <div className="head-actions">
            <button
              className="ghost"
              onClick={() => {
                setPromptDraft(state.locale === 'en-US' ? DEFAULT_PROMPT_EN : DEFAULT_PROMPT)
                setPromptDirty(true)
              }}
            >
              {t('恢复默认')}
            </button>
            <button
              className="primary"
              disabled={!promptDirty}
              onClick={() => void savePrompt()}
            >
              {t('保存')}
            </button>
          </div>
        </div>
      </div>

      <div className="panel-card">
        <div className="card-head">
          <h2>{t('结合上下文')}</h2>
          <input
            type="checkbox"
            className="switch"
            checked={settings.useContext}
            onChange={(event) => void patch({ useContext: event.target.checked })}
          />
        </div>
        <p className="muted">
          {t('开启后，点「注解 / 提问」时会读取选中位置前后各 {count} 字，把【选中】部分标出来后一起发给模型。只读取当前应用的无障碍文本，不截屏；取不到时自动只发选中文字。', {
            count: settings.contextChars
          })}
        </p>
        <div className="context-length">
          <span>{t('前后各')}</span>
          <input
            key={settings.contextChars}
            type="number"
            min="100"
            max="1000"
            step="50"
            defaultValue={settings.contextChars}
            disabled={!settings.useContext}
            onBlur={(event) => {
              const value = Number(event.target.value)
              void patch({
                contextChars:
                  Number.isFinite(value) && value > 0
                    ? Math.min(1000, Math.max(100, value))
                    : 100
              })
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
          />
          <span>{t('字')}</span>
          <span className="muted">
            {t('会多发送约 2 倍上下文，费用通常为原来的 1.5–2 倍。')}
          </span>
        </div>
      </div>

    </section>
  )
}