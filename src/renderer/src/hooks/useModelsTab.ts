import type { AppState } from '../../../shared/types.ts'
import { isLocalAddress, presetById, presetDisplayName } from '../../../shared/presets.ts'
import { usageMultiplier } from '../../../shared/pricing.ts'
import { t } from '../i18n.ts'
import { useCustomProviders } from './useCustomProviders.ts'
import { usePresetSetup } from './usePresetSetup.ts'

export function useModelsTab(
  state: AppState,
  setState: (next: AppState) => void,
  flash: (message: string) => void
) {
  const custom = useCustomProviders(setState, flash)
  const preset = usePresetSetup(state, setState, flash)
  const settings = state.settings
  const activeProviderInfo = state.providers.find(
    (provider) => provider.id === settings.defaultProviderId
  )
  const activePresetInfo = activeProviderInfo
    ? presetById(activeProviderInfo.presetId ?? '')
    : undefined
  const activeLabel = activeProviderInfo
    ? presetDisplayName(
        activePresetInfo?.id ?? activeProviderInfo.presetId ?? activeProviderInfo.id,
        activeProviderInfo.name,
        state.locale
      )
    : t('还没有配置 AI')
  const activeIsLocal = activeProviderInfo
    ? isLocalAddress(activeProviderInfo.baseUrl)
    : settings.localOnly
  const modeMismatch = Boolean(activeProviderInfo) && activeIsLocal !== settings.localOnly
  const activeMultiplier = activeProviderInfo
    ? usageMultiplier({
        model: settings.defaultModel,
        local: activeIsLocal,
        fallbackIn: activeProviderInfo.priceIn,
        fallbackOut: activeProviderInfo.priceOut,
        useFallback: !activeProviderInfo.builtin
      })
    : null

  return {
    ...custom,
    ...preset,
    settings,
    activeProviderInfo,
    activeLabel,
    activeIsLocal,
    modeMismatch,
    activeMultiplier
  }
}
