import type { AppState } from '../../../shared/types.ts'
import {
  PROVIDER_PRESETS,
  presetName,
  presetTagline
} from '../../../shared/presets.ts'
import { t } from '../i18n.ts'

interface ProviderPresetsProps {
  state: AppState
  selectedPresetId: string
  selectPreset: (presetId: string, source: AppState) => void
}

export function ProviderPresets({
  state,
  selectedPresetId,
  selectPreset
}: ProviderPresetsProps): JSX.Element {
  const visiblePresets = PROVIDER_PRESETS.filter((preset) => preset.local === state.settings.localOnly)
  return (
    <div className="panel-card">
      <div className="card-head">
        <h2>{t('选择服务商')}</h2>
        <span className="muted">{state.settings.localOnly ? t('本机') : t('云端')}</span>
      </div>
      <div className="preset-grid">
        {visiblePresets.map((preset) => {
          const provider = state.providers.find(
            (item) => (item.presetId ?? item.id) === preset.id
          )
          const configured = preset.local
            ? (provider?.models.length ?? 0) > 0
            : Boolean(provider?.hasKey)
          return (
            <button
              key={preset.id}
              className={
                selectedPresetId === preset.id ? 'preset-card selected' : 'preset-card'
              }
              onClick={() => selectPreset(preset.id, state)}
            >
              <span className="preset-name">
                {presetName(preset, state.locale)}
                {(preset.free || (preset.freeModels?.length ?? 0) > 0) && (
                  <span className="free-badge">{t('免费')}</span>
                )}
              </span>
              <span className="preset-tagline">{presetTagline(preset, state.locale)}</span>
              <span className={configured ? 'preset-state ok' : 'preset-state'}>
                {configured ? t('已配置') : t('未配置')}
              </span>
            </button>
          )
        })}
      </div>
      <p className="hint">
        {t('标有「免费」的服务商或模型由服务商提供免费额度，具体额度和有效期以服务商页面为准。')}
      </p>
    </div>
  )
}
