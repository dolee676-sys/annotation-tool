import type { AnswerLanguageSetting, LanguageSetting } from './i18n.ts'
import { DEFAULT_PROMPT } from './prompts.ts'

export type AnswerDepth = 'brief' | 'standard' | 'deep'
export type DomainMode = 'general' | 'programming'
export type ProjectMode = 'retrieve' | 'all'

export interface DetectedApp {
  name: string
  lastSeen: number
  count: number
}

interface SettingDefinition<T> {
  defaultValue: T
  choices?: readonly T[]
  normalize: (value: unknown, fallback: T) => T
}

function defineSetting<T>(
  defaultValue: T,
  normalize: SettingDefinition<T>['normalize']
): SettingDefinition<T> {
  return { defaultValue, normalize }
}

function enumSetting<T extends string>(defaultValue: T, choices: readonly T[]): SettingDefinition<T> {
  return defineSetting(defaultValue, (value, fallback) =>
    choices.includes(value as T) ? (value as T) : fallback
  )
}

function text(value: unknown, fallback: string, maxLength: number, allowEmpty = true): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim().slice(0, maxLength)
  return allowEmpty || trimmed ? trimmed : fallback
}

function stringList(value: unknown, fallback: string[], maxLength: number): string[] {
  if (!Array.isArray(value)) return [...fallback]
  return Array.from(
    new Set(value.map((item) => String(item).trim()).filter(Boolean))
  ).slice(0, maxLength)
}

export const settingDefinitions = {
  language: enumSetting<LanguageSetting>('system', ['system', 'zh-CN', 'en-US']),
  answerLanguage: enumSetting<AnswerLanguageSetting>('auto', ['auto', 'zh-CN', 'en-US']),
  enabled: defineSetting(true, (value, fallback) =>
    typeof value === 'boolean' ? value : fallback
  ),
  localOnly: defineSetting(true, (value, fallback) =>
    typeof value === 'boolean' ? value : fallback
  ),
  filterMode: enumSetting<'all' | 'whitelist'>('all', ['all', 'whitelist']),
  whitelist: defineSetting<string[]>([], (value, fallback) => stringList(value, fallback, 80)),
  prompt: defineSetting(DEFAULT_PROMPT, (value, fallback) =>
    text(value, fallback, Number.MAX_SAFE_INTEGER, false)
  ),
  answerDepth: enumSetting<AnswerDepth>('standard', ['brief', 'standard']),
  domainMode: enumSetting<DomainMode>('general', ['general', 'programming']),
  autoDomainByApp: defineSetting(true, (value, fallback) =>
    typeof value === 'boolean' ? value : fallback
  ),
  programmingPrompt: defineSetting('', (value, fallback) => text(value, fallback, 12000)),
  currentProjectPath: defineSetting('', (value, fallback) => text(value, fallback, 500)),
  referenceProjectPath: defineSetting('', (value, fallback) => text(value, fallback, 500)),
  projectInclude: defineSetting<string[]>([], (value, fallback) => stringList(value, fallback, 200)),
  projectMode: enumSetting<ProjectMode>('retrieve', ['retrieve']),
  fullProjectDiagnosis: defineSetting(false, (value, fallback) =>
    typeof value === 'boolean' ? value : fallback
  ),
  defaultProviderId: defineSetting('ollama', (value, fallback) =>
    typeof value === 'string' ? value : fallback
  ),
  defaultModel: defineSetting('', (value, fallback) =>
    text(value, fallback, Number.MAX_SAFE_INTEGER, false)
  ),
  launchAtLogin: defineSetting(false, (value, fallback) =>
    typeof value === 'boolean' ? value : fallback
  ),
  useContext: defineSetting(true, (value, fallback) =>
    typeof value === 'boolean' ? value : fallback
  ),
  contextChars: defineSetting(300, (value, fallback) =>
    typeof value === 'number' && Number.isFinite(value)
      ? Math.min(1000, Math.max(100, Math.round(value)))
      : fallback
  ),
  historyEnabled: defineSetting(true, (value, fallback) =>
    typeof value === 'boolean' ? value : fallback
  ),
  autoDownloadUpdates: defineSetting(false, (value, fallback) =>
    typeof value === 'boolean' ? value : fallback
  ),
  checkUpdatesOnStartup: defineSetting(true, (value, fallback) =>
    typeof value === 'boolean' ? value : fallback
  )
}

export type SettingKey = keyof typeof settingDefinitions

export type SettingValues = {
  [K in SettingKey]: (typeof settingDefinitions)[K]['defaultValue']
}

export type SettingsPatch = {
  [K in SettingKey]?: SettingValues[K]
}

export type SettingsView = SettingValues & {
  detectedApps: DetectedApp[]
}

export const ANSWER_DEPTHS = settingDefinitions.answerDepth.choices ?? ['standard']
export const DOMAIN_MODES = settingDefinitions.domainMode.choices ?? ['general']
export const PROJECT_MODES = settingDefinitions.projectMode.choices ?? ['retrieve']

function normalizeValue<K extends SettingKey>(
  key: K,
  value: unknown,
  fallback: SettingValues[K]
): SettingValues[K] {
  const definition = settingDefinitions[key] as unknown as SettingDefinition<SettingValues[K]>
  return definition.normalize(value, fallback)
}

function cloneValue<T>(value: T): T {
  return Array.isArray(value) ? ([...value] as T) : value
}

export function createDefaultSettingsView(): SettingsView {
  const values = Object.fromEntries(
    (Object.keys(settingDefinitions) as SettingKey[]).map((key) => [
      key,
      cloneValue(settingDefinitions[key].defaultValue)
    ])
  ) as SettingValues
  return { ...values, detectedApps: [] }
}

export function normalizeSettings(raw: Partial<SettingsView>): SettingsView {
  const defaults = createDefaultSettingsView()
  const merged: Record<string, unknown> = { ...defaults, ...raw }
  for (const key of Object.keys(settingDefinitions) as SettingKey[]) {
    merged[key] = normalizeValue(key, merged[key], defaults[key])
  }
  merged.detectedApps = Array.isArray(raw.detectedApps) ? raw.detectedApps : []
  return merged as unknown as SettingsView
}

export function applySettingsPatch<T extends SettingsView>(current: T, patch: SettingsPatch): T {
  const next: Record<string, unknown> = { ...current }
  for (const key of Object.keys(patch) as SettingKey[]) {
    if (!Object.hasOwn(settingDefinitions, key)) continue
    next[key] = normalizeValue(key, patch[key], current[key])
  }
  return next as T
}
