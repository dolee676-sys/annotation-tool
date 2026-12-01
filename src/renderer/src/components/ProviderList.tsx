import type { AppState, SettingsPatch } from '../../../shared/types.ts'
import { t } from '../i18n.ts'
import { readableError } from '../logic/format.ts'
import { ProviderCard, type TestState } from './ProviderCard.tsx'
import type { ProviderEditorState } from '../hooks/useCustomProviders.ts'

interface ProviderListProps {
  state: AppState
  tests: Record<string, TestState>
  setState: (next: AppState) => void
  setEditor: (editor: ProviderEditorState | null) => void
  testProvider: (id: string) => Promise<void>
  patch: (next: SettingsPatch, note?: string) => Promise<void>
  flash: (message: string) => void
}

export function ProviderList({
  state,
  tests,
  setState,
  setEditor,
  testProvider,
  patch,
  flash
}: ProviderListProps): JSX.Element {
  const settings = state.settings
  return (
    <div className="provider-list">
      {state.providers
        .filter((provider) => !provider.presetId)
        .map((provider) => (
          <ProviderCard
            key={provider.id}
            provider={provider}
            test={tests[provider.id]}
            isDefault={provider.id === settings.defaultProviderId}
            onTest={() => void testProvider(provider.id)}
            onEdit={() =>
              setEditor({
                id: provider.id,
                name: provider.name,
                kind: provider.kind,
                baseUrl: provider.baseUrl,
                apiKey: '',
                priceIn: provider.priceIn,
                priceOut: provider.priceOut
              })
            }
            onRemove={async () => {
              if (!window.confirm(t('删除「{name}」？', { name: provider.name }))) return
              try {
                setState(await window.zhujie.removeProvider(provider.id))
                flash(t('已删除'))
              } catch (error) {
                flash(readableError(error))
              }
            }}
            onUseModel={(model) => {
              void patch(
                { defaultProviderId: provider.id, defaultModel: model },
                t('默认模型：{model}', { model })
              )
            }}
            currentModel={
              provider.id === settings.defaultProviderId ? settings.defaultModel : ''
            }
          />
        ))}
    </div>
  )
}
