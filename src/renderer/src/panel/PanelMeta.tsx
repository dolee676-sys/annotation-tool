import type { PanelInit } from '../../../shared/types.ts'

export function PanelQuote({
  init,
  t
}: {
  init: PanelInit | null
  t: (key: string) => string
}): JSX.Element {
  return (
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
  )
}

interface PanelFooterProps {
  busy: boolean
  footerStatus: string
  favoriteError: string
  lightModel: boolean
  contextChars: number
  domain: string
  pinnedOpen: boolean
  localOnly: boolean
  t: (key: string) => string
}

export function PanelFooter({
  busy,
  footerStatus,
  favoriteError,
  lightModel,
  contextChars,
  domain,
  pinnedOpen,
  localOnly,
  t
}: PanelFooterProps): JSX.Element {
  return (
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
      {contextChars > 0 && <span className="context-badge">{t('结合上下文')}</span>}
      {domain === 'programming' && <span className="domain-badge">{t('编程')}</span>}
      {pinnedOpen && <span className="pin-badge">{t('已钉住')}</span>}
      {localOnly && <span className="local-badge">{t('仅本机')}</span>}
    </footer>
  )
}
