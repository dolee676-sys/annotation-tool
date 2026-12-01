import type { ProviderView, SettingsView } from '../../../shared/types.ts'
import { modelDisplayName } from '../../../shared/modelCatalog.ts'
import { t } from '../i18n.ts'
import { MultiplierBadge } from './MultiplierBadge.tsx'

interface ActiveProviderCardProps {
  activeLabel: string
  activeProviderInfo?: ProviderView
  settings: SettingsView
  activeIsLocal: boolean
  modeMismatch: boolean
  activeMultiplier: number | null
}

export function ActiveProviderCard({
  activeLabel,
  activeProviderInfo,
  settings,
  activeIsLocal,
  modeMismatch,
  activeMultiplier
}: ActiveProviderCardProps): JSX.Element {
  return (
    <div className="active-card">
      <div className="active-main">
        <span className="muted">{t('当前使用')}</span>
        <strong>{activeLabel}</strong>
        <span className="active-model-name">
          {settings.defaultModel
            ? modelDisplayName(
                activeProviderInfo?.presetId ?? activeProviderInfo?.id,
                settings.defaultModel
              )
            : t('还没有选择模型')}
          {settings.defaultModel && <MultiplierBadge value={activeMultiplier} />}
        </span>
        {modeMismatch && (
          <span className="active-warn">
            {activeIsLocal
              ? t('已切到云端模式，但当前仍用本机模型；选一家云端服务并保存后生效。')
              : t('已切到本机模式，云端模型会被拦截；请选择一个本机模型。')}
          </span>
        )}
      </div>
      <span className={activeIsLocal ? 'pill' : 'pill warn'}>
        {activeIsLocal ? t('仅本机') : t('云端')}
      </span>
    </div>
  )
}

interface ModeSwitchProps {
  localOnly: boolean
  changeMode: (local: boolean) => Promise<void>
}

export function ModeSwitch({ localOnly, changeMode }: ModeSwitchProps): JSX.Element {
  return (
    <div className="mode-switch">
      <button
        className={localOnly ? 'mode active' : 'mode'}
        onClick={() => void changeMode(true)}
      >
        <strong>{t('本机模型')}</strong>
        <span>{t('Ollama / LM Studio · 文字不离开电脑')}</span>
      </button>
      <button
        className={!localOnly ? 'mode active' : 'mode'}
        onClick={() => void changeMode(false)}
      >
        <strong>{t('云端 AI')}</strong>
        <span>{t('DeepSeek / 通义 / Kimi 等 · 需要 API Key')}</span>
      </button>
    </div>
  )
}
