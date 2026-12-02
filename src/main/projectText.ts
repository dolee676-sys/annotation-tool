/**
 * Text tokens, hashing, cached reads and line numbering.
 * Function bodies are copied verbatim from the original projectContext.ts.
 */

import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { readSafe } from './projectScan.ts'

export function tokens(text: string): string[] {
  const matches = text.match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) || []
  const set = new Set<string>()
  for (const m of matches) set.add(m.toLowerCase())
  return Array.from(set)
}

const contentCache = new Map<string, { mtime: number; text: string }>()

export function cachedRead(abs: string, cap = Number.POSITIVE_INFINITY): string | null {
  try {
    const mtime = statSync(abs).mtimeMs
    const hit = contentCache.get(abs)
    if (hit && hit.mtime === mtime) return hit.text
    const text = readSafe(abs, cap)
    if (text === null) return null
    contentCache.set(abs, { mtime, text })
    return text
  } catch {
    return null
  }
}

export function hash(text: string): string {
  return createHash('sha1').update(text).digest('hex')
}

export function numberedLines(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((value, index) => `${String(index + 1).padStart(4, ' ')} | ${value}`)
    .join('\n')
}
