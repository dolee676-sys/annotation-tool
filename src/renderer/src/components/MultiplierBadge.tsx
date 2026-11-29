import { formatUsageMultiplier } from '../../../shared/pricing'
import { t } from '../i18n'
import { multiplierTone } from '../logic/format'

export function MultiplierBadge({ value }: { value: number | null }): JSX.Element | null {
  if (value === null) {
    return (
      <span className="multiplier unknown" title={t('未收录该模型价格，暂不比较')}>
        —
      </span>
    )
  }
  const tone = multiplierTone(value)
  return (
    <span
      className={`multiplier ${tone}`}
      title={t('相对 deepseek-flash 的 token 价格；按每百万 tokens 输入+输出估算，实际以用量页为准')}
    >
      {formatUsageMultiplier(value)}
    </span>
  )
}