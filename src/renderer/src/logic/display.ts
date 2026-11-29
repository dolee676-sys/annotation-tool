import { getI18nLocale, t } from '../i18n.ts'
import {
  fmtNum as fmtNumLocale,
  fmtTime as fmtTimeLocale,
  multiplierSuffix as multiplierSuffixWith,
  relativeTime as relativeTimeWith
} from './format.ts'

export const fmtNum = (n: number): string => fmtNumLocale(n, getI18nLocale())

export const fmtTime = (ts: number): string => fmtTimeLocale(ts, getI18nLocale())

export const multiplierSuffix = (value: number | null): string => multiplierSuffixWith(value, t)

export const relativeTime = (ts: number): string => relativeTimeWith(ts, t)