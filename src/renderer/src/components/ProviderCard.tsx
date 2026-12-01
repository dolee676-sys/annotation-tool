import type { ProviderView } from '../../../shared/types.ts'
import { presetById } from '../../../shared/presets.ts'
import { usageMultiplier } from '../../../shared/pricing.ts'
import { modelDisplayName } from '../../../shared/modelCatalog.ts'
import { t } from '../i18n.ts'
import { MultiplierBadge } from './MultiplierBadge.tsx'

export interface TestState {
  loading?: boolean
  ok?: boolean
  error?: string
  models?: number
}

interface ProviderCardProps {
  provider: ProviderView
  test?: TestState
  isDefault: boolean
  currentModel: string
  onTest: () => void
  onEdit: () => void
  onRemove: () => void
  onUseModel: (model: string) => void
}

export function ProviderCard({
  provider,
  test,
  isDefault,
  currentModel,
  onTest,
  onEdit,
  onRemove,
  onUseModel
}: ProviderCardProps): JSX.Element {
  const local = /^(http:\/\/)?(localhost|127\.0\.0\.1|\[::1\])/i.test(provider.baseUrl)
  const preset = presetById(provider.presetId ?? '')
  const hasFree = local || Boolean(preset?.free) || (preset?.freeModels?.length ?? 0) > 0
  return (
    <div className={isDefault ? 'provider-card default' : 'provider-card'}>
      <div className="provider-head">
        <div>
          <h3>
            {provider.name}
            {isDefault && <span className="pill accent">{t('默认')}</span>}
            <span className={local ? 'pill' : 'pill warn'}>
              {local ? t('本机') : t('外部')}
            </span>
            {hasFree && <span className="free-badge">{t('免费')}</span>}
          </h3>
          <code className="provider-url">{provider.baseUrl}</code>
        </div>
        <div className="provider-actions">
          <button className="ghost" onClick={onTest} disabled={test?.loading}>
            {test?.loading ? t('测试中…') : t('测试 / 拉取模型')}
          </button>
          <button className="ghost" onClick={onEdit}>
            {t('编辑')}
          </button>
          {!provider.builtin && (
            <button className="ghost danger" onClick={onRemove}>
              {t('删除')}
            </button>
          )}
        </div>
      </div>

      <div className="model-chips">
        {provider.models.length === 0 ? (
          <span className="muted">{t('尚未获取模型列表')}</span>
        ) : (
          provider.models.map((model) => (
            <button
              key={model}
              className={model === currentModel ? 'chip-model active' : 'chip-model'}
              onClick={() => onUseModel(model)}
              title={t('设为默认模型')}
            >
              {modelDisplayName(provider.presetId ?? provider.id, model)}
              <MultiplierBadge
                value={usageMultiplier({
                  model,
                  local,
                  fallbackIn: provider.priceIn,
                  fallbackOut: provider.priceOut,
                  useFallback: !provider.builtin
                })}
              />
            </button>
          ))
        )}
      </div>

      {test?.error && <p className="test-error">{test.error}</p>}
      {test?.ok && (
        <p className="test-ok">{t('连接正常，发现 {count} 个模型。', { count: test.models ?? 0 })}</p>
      )}
      {provider.hasKey && <span className="key-flag">{t('已保存 API Key')}</span>}
    </div>
  )
}