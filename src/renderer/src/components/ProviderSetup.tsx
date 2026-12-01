import type { AppState, ProviderView } from '../../../shared/types.ts'
import { presetGuide, presetName, type ProviderPreset } from '../../../shared/presets.ts'
import { t } from '../i18n.ts'
import { ModelPicker } from './ModelPicker.tsx'
import { PresetGuide } from './PresetGuide.tsx'

interface ProviderSetupProps {
  state: AppState
  preset: ProviderPreset
  provider: ProviderView
  keyDraft: string
  setKeyDraft: (value: string) => void
  modelDraft: string
  setModelDraft: (value: string) => void
  presetBusy: boolean
  presetNotice: { ok: boolean; message: string } | null
  savePresetSettings: (modelOverride?: string) => Promise<void>
  detectLocalModels: () => Promise<void>
}

export function ProviderSetup({
  state,
  preset,
  provider,
  keyDraft,
  setKeyDraft,
  modelDraft,
  setModelDraft,
  presetBusy,
  presetNotice,
  savePresetSettings,
  detectLocalModels
}: ProviderSetupProps): JSX.Element {
  const activePresetName = presetName(preset, state.locale)
  const activeChoices = Array.from(new Set([...provider.models, ...preset.models]))
  return (
    <div className="panel-card setup-card">
      <div className="card-head">
        <h2>{activePresetName} {t('设置')}</h2>
        <span className="muted">
          {preset.local ? t('不用填 Key') : t('需要 API Key')}
        </span>
      </div>

      {!preset.local && (
        <label className="field">
          <span>API Key</span>
          <input
            type="password"
            value={keyDraft}
            placeholder={
              provider.hasKey
                ? t('已保存，留空表示不修改')
                : preset.keyHint ?? t('粘贴 API Key')
            }
            onChange={(event) => setKeyDraft(event.target.value)}
          />
          {preset.keyUrl && (
            <a
              className="field-link"
              href={preset.keyUrl}
              target="_blank"
              rel="noreferrer"
            >
              {t('没有 Key？去 {name} 获取', { name: activePresetName })}
            </a>
          )}
        </label>
      )}

      <ModelPicker
        preset={preset}
        provider={provider}
        presetId={preset.id}
        choices={activeChoices}
        modelDraft={modelDraft}
        setModelDraft={setModelDraft}
      />

      {!preset.local && (
        <details className="mini-advanced">
          <summary>{t('列表里没有我要的模型？手动填写')}</summary>
          <input
            value={modelDraft}
            placeholder={t('直接输入模型名，例如 deepseek-flash')}
            onChange={(event) => setModelDraft(event.target.value)}
          />
        </details>
      )}

      <div className="setup-actions">
        <button
          className="primary"
          disabled={presetBusy}
          onClick={() => void savePresetSettings()}
        >
          {presetBusy
            ? t('处理中…')
            : preset.local
              ? modelDraft
                ? t('保存并使用')
                : t('检测本机模型并启用')
              : t('保存并测试')}
        </button>
        {preset.local && (
          <button
            className="ghost"
            disabled={presetBusy}
            onClick={() => void detectLocalModels()}
          >
            {t('重新检测模型')}
          </button>
        )}
        <span className="muted">
          {preset.local
            ? t('只访问本机端口，文字不离开电脑。')
            : t('选中的文字会发送给 {name}，请勿用于敏感内容。', {
                name: activePresetName
              })}
        </span>
      </div>

      {presetNotice && (
        <p className={presetNotice.ok ? 'test-ok' : 'test-error'}>
          {presetNotice.message}
        </p>
      )}

      <PresetGuide
        name={activePresetName}
        local={preset.local}
        keyUrl={preset.keyUrl}
        guide={presetGuide(preset, state.locale)}
      />
    </div>
  )
}
