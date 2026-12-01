import type { ProviderView } from '../../../shared/types.ts'
import type { ProviderPreset } from '../../../shared/presets.ts'
import type { ModelGroup } from '../../../shared/modelCatalog.ts'
import { groupQwenModels, modelDisplayName } from '../../../shared/modelCatalog.ts'
import { usageMultiplier } from '../../../shared/pricing.ts'
import { t } from '../i18n.ts'
import { multiplierSuffix } from '../logic/display.ts'

const MODEL_GROUP_LABELS: Record<ModelGroup, string> = {
  recommended: '推荐（按注解/问答效果排序）',
  text: '其他对话模型',
  other: '图片 / 语音 / 向量等（不用于文字注解）'
}

interface ModelPickerProps {
  preset: ProviderPreset
  provider: ProviderView
  presetId: string
  choices: string[]
  modelDraft: string
  setModelDraft: (model: string) => void
}

export function ModelPicker({
  preset,
  provider,
  presetId,
  choices,
  modelDraft,
  setModelDraft
}: ModelPickerProps): JSX.Element {
  const modelGroups = presetId === 'qwen' ? groupQwenModels(choices) : null
  return (
    <>
      <label className="field">
        <span>{t('模型')}</span>
        {choices.length > 0 ? (
          <select value={modelDraft} onChange={(event) => setModelDraft(event.target.value)}>
            {modelDraft && !choices.includes(modelDraft) && (
              <option value={modelDraft}>{modelDraft}{t('（当前）')}</option>
            )}
            {!modelDraft && <option value="">{t('请选择模型')}</option>}
            {(() => {
              const renderOption = (model: string): JSX.Element => (
                <option key={model} value={model}>
                  {modelDisplayName(presetId, model)}
                  {multiplierSuffix(
                    usageMultiplier({
                      model,
                      local: preset.local,
                      fallbackIn: provider.priceIn,
                      fallbackOut: provider.priceOut,
                      useFallback: !provider.builtin
                    })
                  )}
                </option>
              )
              if (!modelGroups) return choices.map(renderOption)
              return modelGroups.map((entry) =>
                entry.models.length > 0 ? (
                  <optgroup key={entry.group} label={t(MODEL_GROUP_LABELS[entry.group])}>
                    {entry.models.map(renderOption)}
                  </optgroup>
                ) : null
              )
            })()}
          </select>
        ) : (
          <div className="model-empty">
            {preset.local
              ? t('还没检测到本机模型。点下面的按钮，会读取你已经下载的模型。')
              : t('这个服务商没有预置模型，请手动填写模型名。')}
          </div>
        )}
      </label>
      <p className="hint">
        {t('模型旁的倍率以 deepseek-flash 为 1.00×，精确到 0.01×；按每百万 tokens 输入+输出价格估算，数字越小越省，仅用于横向比较，实际费用以用量页为准。')}
      </p>
      {presetId === 'qwen' && (
        <p className="hint">
          {t('百炼返回的图片、语音、向量等不能用于文字对话的模型已自动过滤，列表只保留文字对话模型。')}
        </p>
      )}
      <p className="hint">
        {t('免费或轻量模型响应快，适合简单注解；复杂提问和连续追问建议选能力更强的模型。')}
      </p>
    </>
  )
}
