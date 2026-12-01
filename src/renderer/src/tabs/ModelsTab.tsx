import type { AppState, SettingsPatch } from '../../../shared/types.ts'
import { t } from '../i18n.ts'
import { useModelsTab } from '../hooks/useModelsTab.ts'
import { ActiveProviderCard, ModeSwitch } from '../components/ActiveProviderCard.tsx'
import { AdvancedProviders } from '../components/AdvancedProviders.tsx'
import { LanguagePreferences } from '../components/LanguagePreferences.tsx'
import { ProviderPresets } from '../components/ProviderPresets.tsx'
import { ProviderSetup } from '../components/ProviderSetup.tsx'

interface ModelsTabProps {
  active: boolean
  state: AppState
  setState: (next: AppState) => void
  patch: (next: SettingsPatch, note?: string) => Promise<void>
  flash: (message: string) => void
}

export function ModelsTab({
  active,
  state,
  setState,
  patch,
  flash
}: ModelsTabProps): JSX.Element | null {
  const modelTab = useModelsTab(state, setState, flash)

  if (!active) return null
  return (
    <section className="section">
      <header className="section-head">
        <div>
          <h1>{t('用哪家 AI')}</h1>
          <p>{t('先选本机还是云端，再选服务商、选模型、填 API Key。接口地址不用管。')}</p>
        </div>
      </header>

      <LanguagePreferences locale={state.locale} settings={modelTab.settings} patch={patch} />
      <ActiveProviderCard
        activeLabel={modelTab.activeLabel}
        activeProviderInfo={modelTab.activeProviderInfo}
        settings={modelTab.settings}
        activeIsLocal={modelTab.activeIsLocal}
        modeMismatch={modelTab.modeMismatch}
        activeMultiplier={modelTab.activeMultiplier}
      />
      <ModeSwitch localOnly={modelTab.settings.localOnly} changeMode={modelTab.changeMode} />
      <ProviderPresets
        state={state}
        selectedPresetId={modelTab.selectedPresetId}
        selectPreset={modelTab.selectPreset}
      />

      {modelTab.activePreset && modelTab.activeProvider && (
        <ProviderSetup
          state={state}
          preset={modelTab.activePreset}
          provider={modelTab.activeProvider}
          keyDraft={modelTab.keyDraft}
          setKeyDraft={modelTab.setKeyDraft}
          modelDraft={modelTab.modelDraft}
          setModelDraft={modelTab.setModelDraft}
          presetBusy={modelTab.presetBusy}
          presetNotice={modelTab.presetNotice}
          savePresetSettings={modelTab.savePresetSettings}
          detectLocalModels={modelTab.detectLocalModels}
        />
      )}

      <AdvancedProviders
        state={state}
        setState={setState}
        patch={patch}
        flash={flash}
        tests={modelTab.tests}
        editor={modelTab.editor}
        setEditor={modelTab.setEditor}
        savingProvider={modelTab.savingProvider}
        saveProvider={modelTab.saveProvider}
        testProvider={modelTab.testProvider}
      />
    </section>
  )
}
