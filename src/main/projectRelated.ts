/**
 * Related-file discovery and shared token scoring.
 * Function bodies are copied verbatim from the original projectContext.ts;
 * the two inline scoring loops are unified into scoreByTokens without
 * changing the formula or the resulting ranking.
 */

import { existsSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import type { PFile } from './projectScan.ts'
import { cachedRead, tokens } from './projectText.ts'
import type { ResolvedReference } from './projectErrorRefs.ts'

export function scoreByTokens(queryTokens: string[], relLower: string, lower: string): number {
  let score = 0
  for (const token of queryTokens) {
    if (relLower.includes(token)) score += 3
    if (lower.includes(token)) score += 1
  }
  return score
}

export function resolveModule(
  current: string,
  files: PFile[],
  fromFile: string,
  specifier: string
): PFile | null {
  const clean = specifier.replace(/\\/g, '/')
  const base = clean.startsWith('.')
    ? resolve(dirname(fromFile), clean)
    : resolve(current, clean)
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.jsx`, `${base}.vue`, `${base}.py`]
  for (const candidate of candidates) {
    for (const suffix of ['', '/index.ts', '/index.tsx', '/index.js', '/index.jsx']) {
      const abs = `${candidate}${suffix}`
      const rel = relative(current, abs).split(sep).join('/')
      if (rel.startsWith('../') || rel === '..' || isAbsolute(rel)) continue
      if (existsSync(abs)) {
        const file = files.find((item) => item.abs === abs)
        if (file) return file
      }
    }
  }
  return null
}

export function relatedFiles(
  current: string,
  files: PFile[],
  primary: PFile,
  refs: ResolvedReference[]
): Array<{ file: PFile; reason: string }> {
  const text = cachedRead(primary.abs)
  if (text === null) return []
  const out: Array<{ file: PFile; reason: string }> = []
  const seen = new Set([primary.rel])
  const add = (file: PFile | null, reason: string): void => {
    if (!file || seen.has(file.rel)) return
    seen.add(file.rel)
    out.push({ file, reason })
  }

  for (const match of text.matchAll(/(?:from\s+|import\s*)['"]([^'"]+)['"]/g)) {
    if (!match[1].startsWith('.')) continue
    add(resolveModule(current, files, primary.abs, match[1]), `被 ${primary.rel} 导入`)
  }
  for (const match of text.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+);/gm)) {
    const name = basename(match[1].replace(/\./g, '/'))
    add(files.find((file) => basename(file.rel) === `${name}.java`) ?? null, `被 ${primary.rel} 导入`)
  }
  for (const match of text.matchAll(/^\s*from\s+([\w.]+)\s+import\s+/gm)) {
    const modulePath = match[1].replace(/\./g, '/')
    add(files.find((file) => file.rel.replace(/\.py$/, '').endsWith(modulePath)) ?? null, `被 ${primary.rel} 导入`)
  }

  const identifiers = new Set<string>()
  for (const ref of refs) {
    for (const token of tokens(ref.raw)) identifiers.add(token)
  }
  const scored = files
    .filter((file) => !seen.has(file.rel) && file.kind === 'code')
    .map((file) => {
      const content = cachedRead(file.abs)?.toLowerCase() ?? ''
      let score = 0
      for (const token of identifiers) if (content.includes(token)) score += 1
      return { file, score }
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
  for (const item of scored.slice(0, Math.max(0, 4 - out.length))) {
    add(item.file, '包含报错中的类名或方法名')
  }
  return out
}
