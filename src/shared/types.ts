import type { Locale } from './i18n.ts'
import type {
  AnswerDepth,
  DetectedApp,
  DomainMode,
  ProjectMode,
  SettingsPatch,
  SettingsView
} from './settingsSchema.ts'

export type {
  AnswerDepth,
  DetectedApp,
  DomainMode,
  ProjectMode,
  SettingsPatch,
  SettingsView
} from './settingsSchema.ts'
export { DEFAULT_PROMPT, DEFAULT_PROMPT_EN } from './prompts.ts'

export type ProviderKind = 'ollama' | 'openai'

export interface ProjectIndexInfo {
  currentPath: string
  referencePath: string
  fileCount: number
  configCount: number
  missing: string[]
  changed: string[]
  evidenceFiles: string[]
  unresolvedFiles: string[]
  ok: boolean
  error?: string
}

export interface ProviderView {
  id: string
  name: string
  kind: ProviderKind
  baseUrl: string
  models: string[]
  hasKey: boolean
  builtin: boolean
  presetId?: string
  priceIn: number
  priceOut: number
}

export interface AppEntry {
  processName: string
  name: string
  path?: string
  title?: string
  running: boolean
  installed: boolean
}

export interface AppState {
  settings: SettingsView
  providers: ProviderView[]
  locale: Locale
  hookStatus: 'starting' | 'running' | 'stopped' | 'error'
  hookError?: string
  version: string
  platform: string
  dataDir: string
  update: UpdateStatus
}

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'latest'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'error'

export interface UpdateStatus {
  phase: UpdatePhase
  currentVersion: string
  latestVersion?: string
  progress?: number
  message?: string
  releaseUrl?: string
}

export interface UpdateProgress {
  progress: number
  message: string
}

export interface UsageRecord {
  id: string
  ts: number
  programName: string
  providerId: string
  providerName: string
  model: string
  chars: number
  contextChars?: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  estimated: boolean
  cost?: number
  latencyMs: number
  ok: boolean
  error?: string
}

export interface UsageBucket {
  key: string
  requests: number
  tokens: number
  cost: number
}

export interface UsageDay {
  date: string
  requests: number
  tokens: number
  cost: number
}

export interface UsageSummary {
  today: { requests: number; tokens: number; cost: number }
  total: { requests: number; tokens: number; cost: number }
  avgLatencyMs: number
  byModel: UsageBucket[]
  byApp: UsageBucket[]
  byDay: UsageDay[]
  recent: UsageRecord[]
}

export interface PanelModelOption {
  providerId: string
  providerName: string
  presetId?: string
  model: string
  free?: boolean
  multiplier?: number | null
}

export const HISTORY_LIMIT = 1000
export const HISTORY_KEEP_RECENT = 200

export type PanelMode = 'annotate' | 'ask'

export interface PanelInit {
  mode: PanelMode
  locale: Locale
  text: string
  programName: string
  providerId: string
  providerName: string
  model: string
  options: PanelModelOption[]
  depth: AnswerDepth
  domain: DomainMode
  fullProjectDiagnosis: boolean
  lightCheck: boolean
  localOnly: boolean
  contextChars: number
  contextEnabled: boolean
  contextPending: boolean
}

export interface PanelContext {
  contextChars: number
  contextEnabled: boolean
  contextPending: boolean
}

export interface PanelDone {
  usage: {
    promptTokens: number
    completionTokens: number
    totalTokens: number
    estimated: boolean
  }
  cost: number
  latencyMs: number
  /** 上下文超出所选模型窗口时的提示；正常情况不返回。 */
  notice?: string
}

export interface HistoryRecord {
  id: string
  conversationId?: string
  ts: number
  mode: PanelMode
  programName: string
  providerName: string
  model: string
  text: string
  question?: string
  answer: string
  contextChars?: number
  depth?: AnswerDepth
  domain?: DomainMode
  totalTokens: number
  cost: number
  ok: boolean
}

export interface HistorySummary {
  id: string
  ts: number
  providerName: string
  model: string
  sourceCount: number
  fromTs: number
  toTs: number
  summary: string
  totalTokens: number
  cost: number
}

export interface FavoriteTurn {
  question?: string
  answer: string
  text: string
}

export interface FavoriteRecord {
  id: string
  turnId: string
  ts: number
  mode: PanelMode
  programName: string
  providerName: string
  model: string
  text: string
  question?: string
  title?: string
  answer: string
  thread?: FavoriteTurn[]
  contextChars?: number
  depth?: AnswerDepth
  domain?: DomainMode
  totalTokens: number
  cost: number
}

export interface FavoriteToggleResult {
  ok: boolean
  favorited: boolean
  id?: string
  error?: string
}

export interface HistoryCompressResult {
  ok: boolean
  error?: string
  compressed: number
  kept: number
  summary?: HistorySummary
}

export interface HistoryCompressProgress {
  done: number
  total: number
  message: string
}

export interface PanelError {
  message: string
}

export interface ProviderPatch {
  id?: string
  name: string
  kind: ProviderKind
  baseUrl: string
  apiKey?: string | null
  model?: string
  priceIn?: number
  priceOut?: number
}

export interface TestProviderResult {
  ok: boolean
  models: string[]
  error?: string
}
