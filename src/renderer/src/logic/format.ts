import { formatUsageMultiplier } from '../../../shared/pricing.ts'
import { DEFAULT_PROMPT, DEFAULT_PROMPT_EN } from '../../../shared/types.ts'
import type { HistoryRecord } from '../../../shared/types.ts'

export type Translate = (key: string, params?: Record<string, string | number>) => string

export const fmtNum = (n: number, locale: string): string => n.toLocaleString(locale)

export const fmtTime = (ts: number, locale: string): string =>
  new Date(ts).toLocaleString(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })

export const readableError = (error: unknown): string => {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export const multiplierTone = (value: number | null): 'unknown' | 'free' | 'low' | 'mid' | 'high' => {
  if (value === null) return 'unknown'
  if (value === 0) return 'free'
  if (value < 0.5) return 'low'
  return value <= 2 ? 'mid' : 'high'
}

export const multiplierSuffix = (value: number | null, t: Translate): string => {
  if (value === null) return ''
  if (value === 0) return t('（免费）')
  return `（${formatUsageMultiplier(value)}）`
}

export const promptForLocale = (prompt: string, locale: string): string => {
  const value = prompt.trim()
  if (locale === 'en-US' && value === DEFAULT_PROMPT.trim()) return DEFAULT_PROMPT_EN
  if (locale === 'zh-CN' && value === DEFAULT_PROMPT_EN.trim()) return DEFAULT_PROMPT
  return prompt
}

export { normalizeAppName } from '../../../shared/appNames.ts'

const THREAD_SEP = String.fromCharCode(0)

export function historyThreadKey(record: HistoryRecord): string {
  return record.conversationId ?? `${record.programName}${THREAD_SEP}${record.text}`
}

export function relativeTime(ts: number, t: Translate, now: number = Date.now()): string {
  const diff = now - ts
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return t('刚刚')
  if (minutes < 60) return t('{count} 分钟前', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('{count} 小时前', { count: hours })
  return t('{count} 天前', { count: Math.floor(hours / 24) })
}