import type { ProviderGuide } from '../../../shared/presets.ts'
import { t } from '../i18n.ts'

interface PresetGuideProps {
  name: string
  local: boolean
  keyUrl?: string
  guide: ProviderGuide | null
}

export function PresetGuide({ name, local, keyUrl, guide }: PresetGuideProps): JSX.Element {
  return (
    <details className="mini-advanced provider-guide">
      <summary>
        {t('怎么配置 {name}', { name })}
        {local ? '' : t('、怎么购买 tokens')}
      </summary>
      <ol className="guide-steps">
        {(guide?.steps ?? []).map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <div className="guide-links">
        {keyUrl && (
          <a href={keyUrl} target="_blank" rel="noreferrer">
            {t('获取 API Key')}
          </a>
        )}
        {guide?.billingUrl && (
          <a href={guide.billingUrl} target="_blank" rel="noreferrer">
            {guide.billingLabel ?? t('充值 / 购买 tokens')}
          </a>
        )}
      </div>
      {guide?.note && <p className="hint">{guide.note}</p>}
    </details>
  )
}
