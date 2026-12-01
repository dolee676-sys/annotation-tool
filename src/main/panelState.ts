import type { AnswerDepth, DomainMode, PanelMode } from '../shared/types.ts'

export interface ConversationTurn {
  id: string
  question?: string
  answer: string
  providerName: string
  model: string
  totalTokens: number
  cost: number
}

export interface ActiveAnnotation {
  mode: PanelMode
  conversationId: string
  question?: string
  context?: string
  contextFull?: string
  text: string
  programName: string
  ideFilePath?: string
  providerId: string
  model: string
  depth: AnswerDepth
  domain: DomainMode
  runId: number
  started: boolean
  pending: boolean
  diagnosing: boolean
  lightCheck: boolean
  fullCheck: boolean
  pinned: boolean
  focusedOnce: boolean
  panelOpenedAt: number
  contextPending: boolean
  forceFresh?: boolean
  turns: ConversationTurn[]
  lastQuestion?: string
  lastAttachments?: string[]
  controller: AbortController | null
  diagnosisController: AbortController | null
}

type PanelResetSource = Pick<
  ActiveAnnotation,
  'mode' | 'providerId' | 'model' | 'depth' | 'domain' | 'lightCheck'
>

export function buildPanelReset(
  source: PanelResetSource,
  providerName: string,
  flags: { fullProjectDiagnosis: boolean; localOnly: boolean },
  followUp = false,
  question?: string,
  files: string[] = [],
  replaceLast = false
): Record<string, unknown> {
  return {
    mode: source.mode,
    followUp,
    replaceLast,
    question,
    files,
    providerId: source.providerId,
    providerName,
    model: source.model,
    depth: source.depth,
    domain: source.domain,
    fullProjectDiagnosis: flags.fullProjectDiagnosis,
    lightCheck: source.lightCheck,
    localOnly: flags.localOnly
  }
}

export function isAnswerDepth(value: unknown): value is AnswerDepth {
  return value === 'brief' || value === 'standard'
}

export type ModelSwitchPlan = 'blocked' | 'reannotate' | 'rerun'

export function planModelSwitch(
  a: { diagnosing: boolean; lastQuestion?: string } | null
): ModelSwitchPlan {
  if (!a || a.diagnosing) return 'blocked'
  return a.lastQuestion ? 'rerun' : 'reannotate'
}

export function resetAnnotationTurns(
  a: Pick<ActiveAnnotation, 'turns' | 'lastQuestion' | 'lastAttachments'>
): void {
  a.turns = []
  a.lastQuestion = undefined
  a.lastAttachments = []
}

export function isDomainMode(value: unknown): value is DomainMode {
  return value === 'general' || value === 'programming'
}

export function contextForDepth(
  full: string,
  selected: string,
  depth: AnswerDepth,
  baseChars: number
): string {
  if (depth === 'deep') return full
  const needle = selected.trim()
  if (!needle) return full.slice(0, Math.min(full.length, baseChars * 2 + 1200))
  const center = full.length / 2
  let best = -1
  let bestDistance = Number.POSITIVE_INFINITY
  let from = 0
  while (from <= full.length) {
    const index = full.indexOf(needle, from)
    if (index < 0) break
    const distance = Math.abs(index + needle.length / 2 - center)
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
    from = index + Math.max(1, needle.length)
  }
  if (best < 0) return full.slice(0, Math.min(full.length, baseChars * 2 + 1200))
  const start = Math.max(0, best - baseChars)
  const end = Math.min(full.length, best + needle.length + baseChars)
  return full.slice(start, end)
}
