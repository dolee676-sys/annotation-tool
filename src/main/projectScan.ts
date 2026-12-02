/**
 * Project traversal, classification and safe filesystem access.
 * Function bodies are copied verbatim from the original projectContext.ts.
 */

import { readFileSync, realpathSync, statSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

export const MAX_FILES = 4000
export const MAX_FILE_BYTES = 300 * 1024
export const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'build',
  'target',
  'out',
  '.idea',
  'dist',
  '.gradle',
  'bin',
  'obj',
  '.next',
  'coverage',
  'logs'
])

export const CODE_EXT = new Set([
  '.java', '.kt', '.kts', '.js', '.jsx', '.ts', '.tsx', '.vue', '.py', '.go',
  '.rs', '.c', '.h', '.cpp', '.hpp', '.cs', '.sql', '.html', '.css', '.scss', '.xml'
])

export interface PFile {
  rel: string
  abs: string
  size: number
  kind: 'config' | 'code' | 'other'
}

export function isConfigFile(name: string): boolean {
  const lower = name.toLowerCase()
  if (/\.(yml|yaml|properties)$/.test(lower)) return true
  if (/^(application|bootstrap)[^/]*\.(yml|yaml|properties)$/.test(lower)) return true
  if (/^(pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|web\.xml|gradle\.properties)$/.test(lower))
    return true
  if (/(config|configuration)[^/]*\.(xml|yml|yaml|json|js|ts)$/.test(lower)) return true
  return false
}

export function isDependencyFile(name: string): boolean {
  return /^(?:package(?:-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|gradle\.properties|gradle\.lockfile|mvnw|mvnw\.cmd|gradlew|gradlew\.bat)$/i.test(name)
}

export function isTextProjectFile(file: PFile): boolean {
  return file.kind !== 'other' || isDependencyFile(file.rel.split('/').pop() ?? '')
}

export function classify(name: string): PFile['kind'] {
  if (isConfigFile(name)) return 'config'
  const dot = name.lastIndexOf('.')
  const ext = dot >= 0 ? name.slice(dot).toLowerCase() : ''
  if (CODE_EXT.has(ext)) return 'code'
  return 'other'
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('项目扫描已取消', 'AbortError')
}

export async function pauseForCancellation(index: number, signal?: AbortSignal): Promise<void> {
  if (index % 32 !== 0) return
  throwIfAborted(signal)
  await new Promise<void>((resolvePause) => setImmediate(resolvePause))
}

export async function walk(
  root: string,
  maxFiles = MAX_FILES,
  sizeCap = MAX_FILE_BYTES,
  signal?: AbortSignal
): Promise<PFile[]> {
  const out: PFile[] = []
  const stack = [root]
  let seen = 0
  while (stack.length > 0 && seen < maxFiles) {
    throwIfAborted(signal)
    const dir = stack.pop() as string
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (seen >= maxFiles) break
      if (signal?.aborted) throwIfAborted(signal)
      if (entry.isDirectory()) {
        if ((entry.name.startsWith('.') && entry.name !== '.mvn') || SKIP_DIRS.has(entry.name)) continue
        stack.push(join(dir, entry.name))
        continue
      }
      if (!entry.isFile() || /^\.env(?:\.|$)/i.test(entry.name)) continue
      seen += 1
      const abs = join(dir, entry.name)
      let size = 0
      try {
        size = (await stat(abs)).size
      } catch {
        continue
      }
      if (size > sizeCap) continue
      out.push({
        rel: relative(root, abs).split(sep).join('/'),
        abs,
        size,
        kind: classify(entry.name)
      })
    }
  }
  return out
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

export function readSafe(abs: string, cap = MAX_FILE_BYTES): string | null {
  try {
    const stat = statSync(abs)
    if (!stat.isFile() || stat.size > cap) return null
    return readFileSync(abs, 'utf8')
  } catch {
    return null
  }
}

export function isWithin(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

export function safeProjectFile(root: string, abs: string): string | null {
  try {
    const realRoot = realpathSync(root)
    const realFile = realpathSync(abs)
    if (!isWithin(realRoot, realFile)) return null
    if (realFile.split(/[\\/]/).some((part) => /^\.env(?:\.|$)/i.test(part))) return null
    return realFile
  } catch {
    return null
  }
}
