import { isLocalBaseUrl } from './ai.ts'
import { isChatModel } from '../shared/modelCatalog.ts'
import { isFreeModel } from '../shared/presets.ts'
import { usageMultiplier } from '../shared/pricing.ts'
import type { PanelModelOption, ProviderView } from '../shared/types.ts'
import type { StoredProvider } from './settings.ts'

export function buildModelOptions(
  providers: ProviderView[],
  currentProvider: StoredProvider | undefined,
  currentProviderId: string,
  currentModel: string
): PanelModelOption[] {
  const options: PanelModelOption[] = []
  for (const provider of providers) {
    if (!isLocalBaseUrl(provider.baseUrl) && !provider.hasKey) continue
    const local = isLocalBaseUrl(provider.baseUrl)
    const providerKey = provider.presetId ?? provider.id
    for (const model of provider.models) {
      if (!isChatModel(providerKey, model)) continue
      options.push({
        providerId: provider.id,
        providerName: provider.name,
        presetId: providerKey,
        model,
        free: isFreeModel(provider.presetId, model, local),
        multiplier: usageMultiplier({
          model,
          local,
          fallbackIn: provider.priceIn,
          fallbackOut: provider.priceOut,
          useFallback: !provider.builtin
        })
      })
    }
  }
  if (!options.some((o) => o.providerId === currentProviderId && o.model === currentModel)) {
    if (currentProvider && currentModel) {
      const local = isLocalBaseUrl(currentProvider.baseUrl)
      options.unshift({
        providerId: currentProvider.id,
        providerName: currentProvider.name,
        presetId: currentProvider.presetId ?? currentProvider.id,
        model: currentModel,
        free: isFreeModel(currentProvider.presetId ?? currentProvider.id, currentModel, local),
        multiplier: usageMultiplier({
          model: currentModel,
          local,
          fallbackIn: currentProvider.priceIn,
          fallbackOut: currentProvider.priceOut,
          useFallback: !currentProvider.builtin
        })
      })
    }
  }
  return options
}
