import type { PanelInit } from '../../../shared/types.ts'
import type { Locale } from '../../../shared/i18n.ts'
import { presetDisplayName } from '../../../shared/presets.ts'
import type { FollowUp, ModelGroup, PanelStatus } from '../panel/types.ts'

interface PanelState {
  mode: 'annotate' | 'ask'
  diagnosisMessage: string
  initialStatus: PanelStatus
  followUps: FollowUp[]
  contextPending: boolean
}

export function groupModelOptions(options: PanelInit['options'], locale: Locale): ModelGroup[] {
  const map = new Map<string, ModelGroup>()
  for (const option of options) {
    const group = map.get(option.providerId) ?? {
      providerId: option.providerId,
      providerKey: option.presetId ?? option.providerId,
      name: presetDisplayName(option.presetId ?? option.providerId, option.providerName, locale),
      models: []
    }
    if (!group.models.some((item) => item.name === option.model)) {
      group.models.push({
        name: option.model,
        free: Boolean(option.free),
        multiplier: option.multiplier
      })
    }
    map.set(option.providerId, group)
  }
  return Array.from(map.values())
}

export function isLightModel(
  model: { model: string; multiplier?: number | null } | null
): boolean {
  return Boolean(
    model &&
      (model.model === 'glm-4-flash' ||
        model.model === 'qwen-turbo' ||
        (model.multiplier != null && model.multiplier > 0 && model.multiplier <= 0.5))
  )
}

export function panelAvailability(state: PanelState) {
  const busy =
    Boolean(state.diagnosisMessage) ||
    state.initialStatus === 'waiting' ||
    state.initialStatus === 'streaming' ||
    state.followUps.some(
      (item) => item.status === 'waiting' || item.status === 'streaming'
    )
  const canAsk =
    !busy &&
    !state.contextPending &&
    (state.mode === 'ask' || state.initialStatus === 'done' || state.initialStatus === 'error')
  const lastFollowUp = state.followUps[state.followUps.length - 1]
  const canFavorite =
    !busy && (lastFollowUp ? lastFollowUp.status === 'done' : state.initialStatus === 'done')
  const latestStatus = lastFollowUp ? lastFollowUp.status : state.initialStatus
  return { busy, canAsk, canFavorite, latestStatus }
}

export function buildPanelCopy(
  initialAnswer: string,
  followUps: FollowUp[],
  t: (key: string, params?: Record<string, string | number>) => string
): string {
  return [
    initialAnswer,
    ...followUps.map((item) =>
      item.answer
        ? item.question
          ? t('问：{question}\n答：{answer}', {
              question: item.question,
              answer: item.answer
            })
          : item.answer
        : ''
    )
  ]
    .filter(Boolean)
    .join('\n\n---\n\n')
}

export function panelPlaceholder(
  state: PanelState,
  t: (key: string) => string
): string {
  if (state.diagnosisMessage) return state.diagnosisMessage
  if (state.contextPending) return t('正在读取上下文…')
  const { canAsk } = panelAvailability(state)
  if (!canAsk) {
    if (
      state.mode === 'annotate' &&
      (state.initialStatus === 'waiting' || state.initialStatus === 'streaming')
    ) {
      return t('注解完成后可以继续提问…')
    }
    return t('回答中…')
  }
  if (state.mode === 'annotate') return t('对这段内容继续提问…')
  if (state.followUps.length > 0) return t('继续问这段文字…')
  return t('想问这段文字什么？')
}

export function panelFooterStatus(
  state: PanelState,
  t: (key: string) => string
): string {
  if (state.diagnosisMessage) return state.diagnosisMessage
  if (state.contextPending) return t('正在读取上下文')
  const { busy, latestStatus } = panelAvailability(state)
  if (busy) {
    if (state.initialStatus === 'waiting' && state.followUps.length === 0) {
      return t('正在解析')
    }
    return t('正在回答')
  }
  if (latestStatus === 'done') return t('已记录用量')
  if (latestStatus === 'error') return t('未完成')
  if (state.mode === 'ask' && state.followUps.length === 0) return t('等你提问')
  return t('准备中')
}
