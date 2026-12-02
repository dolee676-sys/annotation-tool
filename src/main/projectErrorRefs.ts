/**
 * Error-stack parsing and reference resolution.
 * Function bodies and regexes are copied verbatim from the original projectContext.ts.
 */

import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import type { PFile } from './projectScan.ts'

export const SOURCE_EXT =
  '(?:java|kt|kts|js|jsx|ts|tsx|vue|py|go|rs|c|h|cpp|hpp|cs|sql|html|css|scss|xml)'

export interface ErrorReference {
  raw: string
  line?: number
  column?: number
}

export interface ResolvedReference extends ErrorReference {
  file: PFile
}

export function cleanReferencePath(raw: string): string {
  return raw
    .replace(/^file:\/\/\//i, '')
    .replace(/^\/([A-Za-z]:[\\/])/, '$1')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
}

export function extractErrorReferences(text: string): ErrorReference[] {
  const found: ErrorReference[] = []
  const patterns = [
    new RegExp(`(?:file:\\/\\/\\/)?\\/?([A-Za-z]:[\\\\/][^()\\r\\n"']+?\\.${SOURCE_EXT}):\\[(\\d+)(?:,(\\d+))?\\]`, 'gi'),
    new RegExp(`(?:file:\\/\\/\\/)?\\/?([A-Za-z]:[\\\\/][^()\\r\\n"']+?\\.${SOURCE_EXT}):(\\d+)(?::(\\d+))?`, 'gi'),
    new RegExp(`((?:[\\w@.-]+[\\\\/])+[\\w@.-]+\\.${SOURCE_EXT}):\\[(\\d+)(?:,(\\d+))?\\]`, 'gi'),
    new RegExp(`File\\s+["']([^"']+\\.${SOURCE_EXT})["']\\s*,\\s*line\\s+(\\d+)`, 'gi'),
    new RegExp(`((?:[A-Za-z]:[\\\\/]|\\/)[^()\\r\\n"']+?\\.${SOURCE_EXT}):(\\d+)(?::(\\d+))?`, 'gi'),
    new RegExp(`(?<![A-Za-z]:[\\\\/])\\b((?:[\\w@.-]+[\\\\/])+[\\w@.-]+\\.${SOURCE_EXT}):(\\d+)(?::(\\d+))?`, 'gi'),
    new RegExp(`\\b([\\w@$.-]+\\.(?:java|kt|py|ts|tsx|js|jsx|go|rs|cs|xml|yml|yaml|properties)):\\[(\\d+)(?:,(\\d+))?\\]`, 'gi'),
    new RegExp(`\\b([\\w@$.-]+\\.(?:java|kt|py|ts|tsx|js|jsx|go|rs|cs|xml|yml|yaml|properties)):(\\d+)(?::(\\d+))?`, 'gi')
  ]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      found.push({
        raw: match[1].replace(/^\/([A-Za-z]:)/, '$1'),
        line: Number(match[2]),
        column: match[3] ? Number(match[3]) : undefined
      })
    }
  }
  const unique: ErrorReference[] = []
  const seen = new Set<string>()
  for (const ref of found) {
    const key = `${ref.raw.replace(/\\/g, '/').toLowerCase()}:${ref.line ?? ''}`
    if (seen.has(key)) continue
    const normalized = ref.raw.replace(/\\/g, '/').toLowerCase()
    const absolute = isAbsolute(normalized) || /^[a-z]:\//i.test(normalized)
    if (
      !absolute &&
      normalized.includes('/') &&
      unique.some((item) => {
        const other = item.raw.replace(/\\/g, '/').toLowerCase()
        return (isAbsolute(other) || /^[a-z]:\//i.test(other)) && other.endsWith(`/${normalized}`)
      })
    ) {
      continue
    }
    seen.add(key)
    unique.push(ref)
  }
  return unique
}

export function resolveReference(
  current: string,
  files: PFile[],
  ref: ErrorReference
): PFile | null {
  const clean = cleanReferencePath(ref.raw)
  const byRel = new Map(files.map((file) => [file.rel.toLowerCase(), file]))
  if (!clean.includes('/')) {
    const sameName = files.filter((file) => basename(file.rel).toLowerCase() === basename(clean).toLowerCase())
    return sameName.length === 1 ? sameName[0] : null
  }
  if (isAbsolute(clean) || /^[A-Za-z]:\//.test(clean)) {
    const abs = resolve(clean)
    const rel = relative(current, abs).split(sep).join('/')
    if (rel.startsWith('../') || rel === '..' || isAbsolute(rel)) return null
    return byRel.get(rel.toLowerCase()) ?? null
  }
  const direct = byRel.get(clean.toLowerCase())
  if (direct) return direct
  const suffix = files.filter((file) => file.rel.toLowerCase().endsWith(`/${clean.toLowerCase()}`))
  if (suffix.length === 1) return suffix[0]
  return null
}
