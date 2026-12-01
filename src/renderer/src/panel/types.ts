import type { AnswerDepth, DomainMode, PanelDone, PanelMode } from '../../../shared/types.ts'

export type PanelStatus = 'idle' | 'waiting' | 'streaming' | 'done' | 'error'

export interface ResetPayload {
  mode: PanelMode
  followUp?: boolean
  replaceLast?: boolean
  question?: string
  files?: string[]
  providerId: string
  providerName: string
  model: string
  depth: AnswerDepth
  domain: DomainMode
  fullProjectDiagnosis: boolean
  lightCheck: boolean
  localOnly: boolean
}

export interface FollowUp {
  id: number
  question: string
  answer: string
  files?: string[]
  status: PanelStatus
  error: string
  meta: PanelDone | null
}

export interface ModelGroup {
  providerId: string
  providerKey: string
  name: string
  models: Array<{ name: string; free: boolean; multiplier?: number | null }>
}
