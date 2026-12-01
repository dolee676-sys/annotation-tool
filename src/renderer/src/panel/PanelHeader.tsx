import type { DomainMode, PanelMode } from '../../../shared/types.ts'
import { modelDisplayName } from '../../../shared/modelCatalog.ts'
import { formatUsageMultiplier } from '../../../shared/pricing.ts'
import type { ModelGroup } from './types.ts'

interface PanelHeaderProps {
  mode: PanelMode
  source: string
  domain: DomainMode
  lightCheck: boolean
  fullProjectDiagnosis: boolean
  selectedValue: string
  groups: ModelGroup[]
  favorited: boolean
  favoriteBusy: boolean
  canFavorite: boolean
  pinnedOpen: boolean
  copied: boolean
  followUpsCount: number
  t: (key: string) => string
  actionsDisabled: boolean
  contextPending: boolean
  diagnosisActive: boolean
  onSetDomain: (domain: DomainMode) => void
  onSetLightCheck: (enabled: boolean) => void
  onSetFullDiagnosis: (enabled: boolean) => void
  onSwitchModel: (providerId: string, model: string) => void
  onToggleFavorite: () => void
  onTogglePin: () => void
  onRegenerate: () => void
  onCopy: () => void
  onClose: () => void
}

export function PanelHeader({
  mode,
  source,
  domain,
  lightCheck,
  fullProjectDiagnosis,
  selectedValue,
  groups,
  favorited,
  favoriteBusy,
  canFavorite,
  pinnedOpen,
  copied,
  followUpsCount,
  t,
  actionsDisabled,
  contextPending,
  diagnosisActive,
  onSetDomain,
  onSetLightCheck,
  onSetFullDiagnosis,
  onSwitchModel,
  onToggleFavorite,
  onTogglePin,
  onRegenerate,
  onCopy,
  onClose
}: PanelHeaderProps): JSX.Element {
  return (
    <header className="panel-head">
      <div className="panel-title">
        <span className={mode === 'ask' ? 'panel-mark ask' : 'panel-mark'} aria-hidden="true" />
        <div>
          <strong>{mode === 'ask' ? t('提问') : t('注解')}</strong>
          <span className="panel-source">{source}</span>
        </div>
      </div>
      <div className="panel-actions">
        {domain === 'programming' && (
          <button
            className="icon-btn domain active"
            title={t('关闭编程模式，回到通用')}
            aria-pressed={true}
            disabled={actionsDisabled}
            onClick={() => onSetDomain('general')}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8.5 7.5L4 12l4.5 4.5" />
              <path d="M15.5 7.5L20 12l-4.5 4.5" />
              <path d="M13.5 5l-3 14" />
            </svg>
          </button>
        )}
        {domain === 'programming' && (
          <>
            <button
              className={lightCheck ? 'icon-btn check active' : 'icon-btn check'}
              title={t('轻量检查（仅下一次提问）：先编译项目一次，再结合该问题回答')}
              aria-pressed={lightCheck}
              disabled={contextPending}
              onClick={() => onSetLightCheck(!lightCheck)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M13 2L4.5 13.5H11l-1 8.5 8.5-12H12l1-8z" />
              </svg>
            </button>
            <button
              className={fullProjectDiagnosis ? 'icon-btn scan active' : 'icon-btn scan'}
              title={t('全盘诊断（仅下一次提问）：编译并读取全部源码、配置和依赖后定位根因')}
              aria-pressed={fullProjectDiagnosis}
              disabled={contextPending}
              onClick={() => onSetFullDiagnosis(!fullProjectDiagnosis)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="7" />
                <circle cx="12" cy="12" r="2" />
                <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
              </svg>
            </button>
          </>
        )}
        <select
          className="model-select"
          value={selectedValue}
          disabled={diagnosisActive}
          onChange={(event) => {
            const [providerId, ...rest] = event.target.value.split('::')
            const nextModel = rest.join('::')
            if (providerId && nextModel) onSwitchModel(providerId, nextModel)
          }}
          title={t('切换模型（同时设为默认）')}
        >
          {!selectedValue && <option value="">{t('选择模型')}</option>}
          {groups.map((group) => (
            <optgroup key={group.providerId} label={group.name}>
              {group.models.map((item) => (
                <option
                  key={`${group.providerId}::${item.name}`}
                  value={`${group.providerId}::${item.name}`}
                >
                  {modelDisplayName(group.providerKey, item.name)}
                  {item.free || item.multiplier === 0
                    ? t('（免费）')
                    : item.multiplier != null
                      ? `（${formatUsageMultiplier(item.multiplier)}）`
                      : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button
          className={favorited ? 'icon-btn star active' : 'icon-btn star'}
          title={favorited ? t('取消收藏') : t('收藏当前问答')}
          disabled={!canFavorite || favoriteBusy}
          onClick={onToggleFavorite}
        >
          <svg
            viewBox="0 0 24 24"
            fill={favorited ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          >
            <path d="M12 3.2l2.7 5.5 6 .9-4.3 4.2 1 6-5.4-2.8-5.4 2.8 1-6-4.3-4.2 6-.9L12 3.2z" />
          </svg>
        </button>
        <button
          className={pinnedOpen ? 'icon-btn pin active' : 'icon-btn pin'}
          title={pinnedOpen ? t('取消钉住，点外部可关闭') : t('钉在当前屏幕上')}
          onClick={onTogglePin}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6z" />
            <path d="M12 14v7" />
          </svg>
        </button>
        <button
          className="icon-btn"
          title={
            mode === 'ask'
              ? t('提问模式请直接重新提问')
              : followUpsCount > 0
                ? t('重新生成注解（会清空追问）')
                : t('重新生成注解')
          }
          disabled={mode === 'ask' || actionsDisabled}
          onClick={onRegenerate}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 11a8 8 0 1 0-2.4 5.7" />
            <path d="M20 4v7h-7" />
          </svg>
        </button>
        <button className="icon-btn" title={copied ? t('已复制') : t('复制内容')} onClick={onCopy}>
          {copied ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12.5l4 4L19 7" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="9" width="10" height="10" rx="2" />
              <path d="M15 9V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
            </svg>
          )}
        </button>
        <button className="icon-btn close" title={t('关闭')} onClick={onClose}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    </header>
  )
}
