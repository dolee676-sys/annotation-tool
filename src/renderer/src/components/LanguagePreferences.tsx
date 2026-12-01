import type { AppState, SettingsPatch, SettingsView } from '../../../shared/types.ts'
import { t } from '../i18n.ts'

interface LanguagePreferencesProps {
  locale: AppState['locale']
  settings: SettingsView
  patch: (next: SettingsPatch, note?: string) => Promise<void>
}

export function LanguagePreferences({
  locale,
  settings,
  patch
}: LanguagePreferencesProps): JSX.Element {
  return (
    <div className="panel-card">
      <div className="card-head">
        <h2>{t('语言')}</h2>
        <span className="muted">
          {locale === 'en-US' ? 'Chinese / English' : '中文 / English'}
        </span>
      </div>
      <label className="field">
        <span>{t('界面语言')}</span>
        <select
          value={settings.language}
          onChange={(event) =>
            void patch({
              language: event.target.value as 'system' | 'zh-CN' | 'en-US'
            })
          }
        >
          <option value="system">{t('跟随系统')}</option>
          <option value="zh-CN">{t('中文')}</option>
          <option value="en-US">English</option>
        </select>
      </label>
      <label className="field">
        <span>{t('回答语言')}</span>
        <select
          value={settings.answerLanguage}
          onChange={(event) =>
            void patch({
              answerLanguage: event.target.value as 'auto' | 'zh-CN' | 'en-US'
            })
          }
        >
          <option value="auto">{t('跟随界面')}</option>
          <option value="zh-CN">{t('中文')}</option>
          <option value="en-US">English</option>
        </select>
      </label>
      {locale === 'en-US' && <p className="hint">{t('语言说明')}</p>}
    </div>
  )
}
