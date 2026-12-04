import { errors as enErrors } from './locales/en-US/errors.ts'
import { history as enHistory } from './locales/en-US/history.ts'
import { panel as enPanel } from './locales/en-US/panel.ts'
import { programming as enProgramming } from './locales/en-US/programming.ts'
import { settings as enSettings } from './locales/en-US/settings.ts'
import { shell as enShell } from './locales/en-US/shell.ts'
import { usage as enUsage } from './locales/en-US/usage.ts'
import { errors as zhErrors } from './locales/zh-CN/errors.ts'
import { history as zhHistory } from './locales/zh-CN/history.ts'
import { panel as zhPanel } from './locales/zh-CN/panel.ts'
import { programming as zhProgramming } from './locales/zh-CN/programming.ts'
import { settings as zhSettings } from './locales/zh-CN/settings.ts'
import { shell as zhShell } from './locales/zh-CN/shell.ts'
import { usage as zhUsage } from './locales/zh-CN/usage.ts'

export type Locale = 'zh-CN' | 'en-US'
export type LanguageSetting = 'system' | Locale
export type AnswerLanguageSetting = 'auto' | Locale

/**
 * 界面文案字典的唯一入口。
 *
 * 拆分背景：原文案是一份 528 键的「中文键 → 英文译文」单字典，集中在
 * i18n.ts 里难以维护。现在按领域拆到 `./locales/<locale>/<domain>.ts`：
 *
 * - 键始终是中文原文（保留拆分前的 key，调用方不用改）。
 * - `zh-CN` 各领域文件的值与键逐字相同，因此 `translate('zh-CN', key)` 仍然
 *   原样返回 key（与拆分前完全一致）；`en-US` 各领域文件的值是英文译文。
 * - 中英两份领域结构一一对应（同名文件、同键集合），由 tests/i18nLocales.test.ts
 *   静态校验：无重复键、键集合一致、文案与拆分前逐字相同。
 *
 * 本文件只做三件事：合并字典（下方 ZH/EN）、判定语言（resolveLocale）、
 * 取词（translate）。文案请改领域文件，不要在这里加字面量。
 */

/** 合并后的中文文案（值恒等于键，保持「键即文案」的历史语义）。 */
const ZH: Record<string, string> = {
  ...zhShell,
  ...zhSettings,
  ...zhPanel,
  ...zhErrors,
  ...zhProgramming,
  ...zhHistory,
  ...zhUsage
}

/** 合并后的英文译文（键为中文原文）。 */
const EN: Record<string, string> = {
  ...enShell,
  ...enSettings,
  ...enPanel,
  ...enErrors,
  ...enProgramming,
  ...enHistory,
  ...enUsage
}

export function isLocale(value: unknown): value is Locale {
  return value === 'zh-CN' || value === 'en-US'
}

export function resolveLocale(setting: LanguageSetting, systemLocale?: string): Locale {
  if (isLocale(setting)) return setting
  return /^en(?:[-_]|$)/i.test(systemLocale ?? '') ? 'en-US' : 'zh-CN'
}

export function resolveAnswerLocale(setting: AnswerLanguageSetting, uiLocale: Locale): Locale {
  return setting === 'auto' ? uiLocale : setting
}

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match
  )
}

/**
 * 取当前语言下的文案并做占位符插值；缺失键回退为键本身（原文）。
 *
 * @param locale 目标语言。
 * @param key 中文原文键。
 * @param params 占位符参数（`{name}` 形式）；缺参时占位符原样保留。
 * @returns 渲染后的文案。
 */
export function translate(
  locale: Locale,
  key: string,
  params?: Record<string, string | number>
): string {
  const template = locale === 'en-US' ? (EN[key] ?? key) : (ZH[key] ?? key)
  return interpolate(template, params)
}
