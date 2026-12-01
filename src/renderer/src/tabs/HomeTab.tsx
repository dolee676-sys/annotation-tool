import type { AppState, SettingsPatch } from '../../../shared/types.ts'
import { t } from '../i18n.ts'
import type { Tab } from '../hooks/useAppState.ts'

interface HomeTabProps {
  active: boolean
  state: AppState
  patch: (next: SettingsPatch, note?: string) => Promise<void>
  onNavigate: (tab: Tab) => void
}

export function HomeTab({ active, state, patch, onNavigate }: HomeTabProps): JSX.Element | null {
  if (!active) return null
  const settings = state.settings
  return (
    <section className="section">
      <header className="section-head">
        <div>
          <h1>{t('选择模式')}</h1>
          <p>{t('通用模式用于日常阅读；编程模式绑定项目，帮你照着写好的项目排查漏配/报错。')}</p>
        </div>
      </header>
      <div className="mode-cards">
        <button
          className={settings.domainMode === 'general' ? 'mode-card active' : 'mode-card'}
          onClick={() => void patch({ domainMode: 'general' })}
        >
          <strong>{t('通用模式')}</strong>
          <span>{t('划词注解 / 提问，结合上下文解释文章、概念、代码。')}</span>
          <em>{settings.domainMode === 'general' ? t('当前使用') : t('点击切换')}</em>
        </button>
        <button
          className={settings.domainMode === 'programming' ? 'mode-card active' : 'mode-card'}
          onClick={() => void patch({ domainMode: 'programming' })}
        >
          <strong>{t('编程模式')}</strong>
          <span>{t('绑定当前项目与参考项目，AI 通读项目与两者差异，定位漏配/报错。')}</span>
          <em>{settings.domainMode === 'programming' ? t('当前使用') : t('点击切换')}</em>
        </button>
      </div>
      <div className="row">
        <button className="ghost" onClick={() => onNavigate('programming')}>
          {t('编程模式设置')}
        </button>
        <button className="ghost" onClick={() => onNavigate('prompt')}>
          {t('通用提示词设置')}
        </button>
      </div>
    </section>
  )
}