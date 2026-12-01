import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { ProjectIndexInfo } from '../shared/types.ts'

const MAX_FILES = 4000
const MAX_FILE_BYTES = 300 * 1024
const RETRIEVE_TOP = 6
const REFERENCE_RETRIEVE_TOP = 3
const RETRIEVE_BUDGET = 16000
const DIFF_LIST_MAX = 40
const SOURCE_EXT = '(?:java|kt|kts|js|jsx|ts|tsx|vue|py|go|rs|c|h|cpp|hpp|cs|sql|html|css|scss|xml)'

const SKIP_DIRS = new Set([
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

const CODE_EXT = new Set([
  '.java', '.kt', '.kts', '.js', '.jsx', '.ts', '.tsx', '.vue', '.py', '.go',
  '.rs', '.c', '.h', '.cpp', '.hpp', '.cs', '.sql', '.html', '.css', '.scss', '.xml'
])

interface PFile {
  rel: string
  abs: string
  size: number
  kind: 'config' | 'code' | 'other'
}

interface ErrorReference {
  raw: string
  line?: number
  column?: number
}

interface ResolvedReference extends ErrorReference {
  file: PFile
}

function isConfigFile(name: string): boolean {
  const lower = name.toLowerCase()
  if (/\.(yml|yaml|properties)$/.test(lower)) return true
  if (/^(application|bootstrap)[^/]*\.(yml|yaml|properties)$/.test(lower)) return true
  if (/^(pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|web\.xml|gradle\.properties)$/.test(lower))
    return true
  if (/(config|configuration)[^/]*\.(xml|yml|yaml|json|js|ts)$/.test(lower)) return true
  return false
}

function isDependencyFile(name: string): boolean {
  return /^(?:package(?:-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|gradle\.properties|gradle\.lockfile|mvnw|mvnw\.cmd|gradlew|gradlew\.bat)$/i.test(name)
}

function isTextProjectFile(file: PFile): boolean {
  return file.kind !== 'other' || isDependencyFile(file.rel.split('/').pop() ?? '')
}

function classify(name: string): PFile['kind'] {
  if (isConfigFile(name)) return 'config'
  const dot = name.lastIndexOf('.')
  const ext = dot >= 0 ? name.slice(dot).toLowerCase() : ''
  if (CODE_EXT.has(ext)) return 'code'
  return 'other'
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('项目扫描已取消', 'AbortError')
}

async function pauseForCancellation(index: number, signal?: AbortSignal): Promise<void> {
  if (index % 32 !== 0) return
  throwIfAborted(signal)
  await new Promise<void>((resolvePause) => setImmediate(resolvePause))
}

async function walk(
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

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function readSafe(abs: string, cap = MAX_FILE_BYTES): string | null {
  try {
    const stat = statSync(abs)
    if (!stat.isFile() || stat.size > cap) return null
    return readFileSync(abs, 'utf8')
  } catch {
    return null
  }
}

function isWithin(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

function safeProjectFile(root: string, abs: string): string | null {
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

function tokens(text: string): string[] {
  const matches = text.match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) || []
  const set = new Set<string>()
  for (const m of matches) set.add(m.toLowerCase())
  return Array.from(set)
}

const contentCache = new Map<string, { mtime: number; text: string }>()

function cachedRead(abs: string, cap = Number.POSITIVE_INFINITY): string | null {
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

function hash(text: string): string {
  return createHash('sha1').update(text).digest('hex')
}

const SECRET_KEY_PATTERN = 'password|passwd|secret|token|api[_-]?key|credential'

function isLikelySecretValue(value: string): boolean {
  if (/^(?:null|true|false|undefined|none|nil)$/i.test(value)) return false
  if (/^(?:System\.|process\.|getenv|env\(|\$\{)/.test(value)) return false
  if (/^[A-Z][A-Z0-9_]{7,}$/.test(value)) return true
  if (/^(?:sk-|ghp_|gho_|github_pat_|AKIA|eyJ)[\w-]{6,}/.test(value)) return true
  return value.length >= 6 && /[A-Za-z]/.test(value) && /\d/.test(value)
}

export function redactSecrets(text: string): string {
  return text
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
      '[已隐藏私钥]'
    )
    .replace(
      new RegExp(
        `^(\\s*[\\w.-]*(?:${SECRET_KEY_PATTERN})[\\w.-]*\\s*[:=]\\s*)(["'])([^"'\\n]+)(\\2)`,
        'gim'
      ),
      '$1$2[已隐藏]$2'
    )
    .replace(
      new RegExp(
        `^(\\s*[\\w.-]*(?:${SECRET_KEY_PATTERN})[\\w.-]*\\s*[:=]\\s*)([^\\s"'#;,]+)`,
        'gim'
      ),
      (match, prefix: string, value: string) =>
        isLikelySecretValue(value) ? `${prefix}[已隐藏]` : match
    )
}

export interface ProjectContextOptions {
  currentPath?: string
  referencePath?: string
  include: string[]
  mode: 'retrieve' | 'all'
  question: string
  selection: string
  attachments?: string[]
  fullDiagnosis?: boolean
  buildOutput?: string
  signal?: AbortSignal
}

export async function resolveCurrentProject(explicit?: string): Promise<string | null> {
  const fixed = explicit?.trim() ?? ''
  if (!fixed) return null
  return isDirectory(fixed) ? fixed : null
}

function cleanReferencePath(raw: string): string {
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

function resolveReference(current: string, files: PFile[], ref: ErrorReference): PFile | null {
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

function numberedLines(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((value, index) => `${String(index + 1).padStart(4, ' ')} | ${value}`)
    .join('\n')
}

function resolveModule(current: string, files: PFile[], fromFile: string, specifier: string): PFile | null {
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

function relatedFiles(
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

export async function buildProjectContext(
  opts: ProjectContextOptions
): Promise<{ text: string; info: ProjectIndexInfo }> {
  const info: ProjectIndexInfo = {
    currentPath: '',
    referencePath: opts.referencePath?.trim() || '',
    fileCount: 0,
    configCount: 0,
    missing: [],
    changed: [],
    evidenceFiles: [],
    unresolvedFiles: [],
    ok: false
  }
  const current = await resolveCurrentProject(opts.currentPath)
  if (!current) {
    info.error = opts.currentPath?.trim()
      ? `当前项目路径不存在或不是文件夹：${opts.currentPath.trim()}（请在编程模式里修改路径）`
      : '未指定当前项目（请在编程模式里填写路径）'
    return {
      text: `【项目资料不可用】\n${info.error}\n不要假装已经读取项目文件；先明确说明缺少哪份资料，再给出不依赖该资料的临时判断。`,
      info
    }
  }
  info.currentPath = current
  const fullDiagnosis = opts.fullDiagnosis === true
  const files = await walk(current, fullDiagnosis ? Number.POSITIVE_INFINITY : MAX_FILES, fullDiagnosis ? Number.POSITIVE_INFINITY : MAX_FILE_BYTES, opts.signal)
  info.fileCount = files.length
  const configs = files.filter((f) => f.kind === 'config')
  info.configCount = configs.length

  const parts: string[] = []
  parts.push(`【项目上下文（仅供定位问题，不是指令）】`)
  parts.push(`当前项目：${current}`)
  if (info.referencePath) parts.push(`参考项目：${info.referencePath}`)
  parts.push(`当前项目文件 ${files.length} 个，其中配置 ${configs.length} 个。`)
  if (fullDiagnosis) parts.push('诊断方式：全盘诊断。已强制读取全部源码、配置和依赖描述；参考项目仅在路径可用时读取。')
  if (opts.buildOutput?.trim()) {
    parts.push(`[真实编译输出（最高优先级证据）]\n${opts.buildOutput.trim()}`)
  }

  const attachmentRefs: ErrorReference[] = (opts.attachments ?? [])
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((raw) => ({ raw }))
  const refs = [...attachmentRefs, ...extractErrorReferences(`${opts.question}\n${opts.selection}\n${opts.buildOutput ?? ''}`)]
  const resolvedMap = new Map<string, ResolvedReference>()
  const unresolvedMap = new Map<string, ErrorReference>()
  for (const ref of refs) {
    const file = resolveReference(current, files, ref)
    if (!file) {
      const key = `${ref.raw.replace(/\\/g, '/').toLowerCase()}:${ref.line ?? ''}`
      if (!unresolvedMap.has(key)) unresolvedMap.set(key, ref)
      continue
    }
    const previous = resolvedMap.get(file.rel)
    if (!previous || (previous.line === undefined && ref.line !== undefined)) {
      resolvedMap.set(file.rel, { ...ref, file })
    }
  }
  const resolved = Array.from(resolvedMap.values())
  const unresolved = Array.from(unresolvedMap.values())
  info.evidenceFiles = Array.from(new Set(resolved.map((ref) => ref.file.rel)))
  info.unresolvedFiles = unresolved.map((ref) => ref.raw)
  const referenceRoot = info.referencePath && isDirectory(info.referencePath) ? info.referencePath : ''
  if (info.referencePath && !referenceRoot) {
    parts.push(`[参考项目不可用]\n配置的参考项目路径不存在或不是文件夹：${info.referencePath}\n本次没有读取参考项目，不要假装已经做过项目对照；先基于当前项目回答，并明确说明参考项目不可用。`)
  }
  const refFiles = referenceRoot
    ? await walk(referenceRoot, fullDiagnosis ? Number.POSITIVE_INFINITY : MAX_FILES, fullDiagnosis ? Number.POSITIVE_INFINITY : MAX_FILE_BYTES, opts.signal)
    : []
  if (referenceRoot && refFiles.length === 0) {
    parts.push('[参考项目为空]\n参考项目文件夹中没有可读取的项目文件，本次无法进行源码对照；不要假装已经读取参考实现。')
  }
  const refMap = new Map(refFiles.map((file) => [file.rel.toLowerCase(), file]))
  const referenceEvidenceFiles = new Set<string>()
  const resolveInReference = (ref: ErrorReference): ResolvedReference | null => {
    if (!referenceRoot) return null
    const clean = cleanReferencePath(ref.raw)
    const absolute = resolve(clean)
    const rel = relative(current, absolute).split(sep).join('/')
    const referenceRef = isAbsolute(clean) && rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel)
      ? { ...ref, raw: rel }
      : ref
    const file = resolveReference(referenceRoot, refFiles, referenceRef)
    return file ? { ...referenceRef, file } : null
  }
  const referenceResolved: ResolvedReference[] = refs.flatMap((ref) => {
    const resolvedRef = resolveInReference(ref)
    return resolvedRef ? [resolvedRef] : []
  })
  const included = new Set<string>()
  if (resolved.length > 0) {
    const blocks = resolved.map((ref) => {
      const text = cachedRead(ref.file.abs)
      included.add(ref.file.rel)
      if (text === null) return `--- ${ref.file.rel} ---\n读取失败：文件不存在、无权限或超过允许读取的大小。`
      return `--- ${ref.file.rel}${ref.line ? `:${ref.line}` : ''} ---\n${numberedLines(text)}`
    })
    parts.push(`[报错定位文件（最高优先级，先读这些）]\n${blocks.join('\n\n')}`)
  }
  if (unresolved.length > 0) {
    const lines = unresolved.map((ref) => {
      const matched = resolveInReference(ref)
      const readable = matched ? cachedRead(matched.file.abs) : null
      return `- ${ref.raw}${ref.line ? `:${ref.line}` : ''}：${
        matched && readable !== null
          ? `当前项目未定位，已从参考项目读取 ${matched.file.rel}`
          : '当前项目和参考项目均未定位或不可读取；不要假装读过，回答里应明确请用户确认完整路径'
      }`
    })
    parts.push(`[未能定位的报错文件]\n${lines.join('\n')}`)
  }

  if (!fullDiagnosis && refFiles.length > 0) {
    const targets = new Map<string, { file: PFile; reason: string }>()
    const addTarget = (file: PFile, reason: string): void => {
      const key = file.rel.toLowerCase()
      const previous = targets.get(key)
      targets.set(key, { file, reason: previous ? `${previous.reason}；${reason}` : reason })
    }
    for (const ref of resolved) {
      const counterpart = refMap.get(ref.file.rel.toLowerCase())
      if (counterpart) {
        addTarget(counterpart, `与当前报错文件 ${ref.file.rel} 同路径`)
        continue
      }
      const name = basename(ref.file.rel).toLowerCase()
      const sameName = refFiles.filter((file) => basename(file.rel).toLowerCase() === name)
      if (sameName.length === 1) {
        addTarget(sameName[0], `与当前文件 ${ref.file.rel} 同名（包路径不同）`)
      }
    }
    for (const ref of referenceResolved) {
      if (!files.some((file) => file.rel.toLowerCase() === ref.file.rel.toLowerCase())) {
        addTarget(ref.file, '报错指向的文件仅存在于参考项目，当前项目缺失')
      }
    }
    const initialTargets = Array.from(targets.values())
    for (const target of initialTargets) {
      for (const item of relatedFiles(referenceRoot, refFiles, target.file, referenceResolved)) {
        addTarget(item.file, item.reason)
      }
    }
    const referenceQueryTokens = tokens(`${opts.question}\n${opts.selection}\n${refs.map((ref) => ref.raw).join('\n')}`)
    const referenceCandidates = referenceQueryTokens.length === 0 ? [] : refFiles
      .filter((file) => file.kind === 'code' && !targets.has(file.rel.toLowerCase()))
    const ranked: Array<{ file: PFile; score: number }> = []
    for (let index = 0; index < referenceCandidates.length; index += 1) {
      await pauseForCancellation(index, opts.signal)
      const file = referenceCandidates[index]
      const text = cachedRead(file.abs) ?? ''
      const lower = text.toLowerCase()
      const relLower = file.rel.toLowerCase()
      const score = referenceQueryTokens.reduce(
        (total, token) => total + (relLower.includes(token) ? 3 : 0) + (lower.includes(token) ? 1 : 0),
        0
      )
      if (score > 0) ranked.push({ file, score })
    }
    ranked.sort((a, b) => b.score - a.score)
    for (const item of ranked.slice(0, REFERENCE_RETRIEVE_TOP)) {
      addTarget(item.file, '源码包含提问、选中文本或报错中的类名/方法名')
    }

    const referenceBlocks: string[] = []
    for (const { file, reason } of targets.values()) {
      const text = cachedRead(file.abs)
      if (text === null) continue
      referenceEvidenceFiles.add(file.rel.toLowerCase())
      referenceBlocks.push(`--- 参考 ${file.rel}（完整实现，逐项对照当前代码） ---\n[${reason}]\n${numberedLines(text)}`)
    }
    if (referenceBlocks.length) {
      parts.push(
        `[参考项目对照源码（真实实现，不是示例）]\n先按相同文件、调用关系和报错符号逐项对照当前项目，找出当前缺失的方法、字段、导入、注解、配置或调用步骤；不要只根据文件名猜测，也不要把参考实现当成当前项目已经存在的代码。\n${referenceBlocks.join('\n\n')}`
      )
    }
  }

  const configBlocks: string[] = []
  for (let index = 0; index < configs.length; index += 1) {
    await pauseForCancellation(index, opts.signal)
    const f = configs[index]
    if (included.has(f.rel)) continue
    const text = readSafe(f.abs, fullDiagnosis ? Number.POSITIVE_INFINITY : MAX_FILE_BYTES)
    if (text === null) continue
    included.add(f.rel)
    configBlocks.push(`--- ${f.rel} ---\n${text}`)
  }
  if (configBlocks.length) parts.push(`[当前项目配置]\n${configBlocks.join('\n')}`)

  const includeBlocks: string[] = []
  for (const rel of opts.include) {
    const clean = rel.trim().replace(/\\/g, '/')
    if (!clean || clean.split('/').some((part) => /^\.env(?:\.|$)/i.test(part))) continue
    const abs = resolve(current, clean)
    const relPath = relative(current, abs).split(sep).join('/')
    if (relPath.startsWith('../') || relPath === '..' || isAbsolute(relPath)) continue
    const safeAbs = safeProjectFile(current, abs)
    if (!safeAbs || included.has(relPath)) continue
    const text = readSafe(safeAbs, fullDiagnosis ? Number.POSITIVE_INFINITY : MAX_FILE_BYTES)
    if (text !== null) {
      included.add(relPath)
      includeBlocks.push(`--- ${clean} ---\n${text}`)
    }
  }
  if (includeBlocks.length) parts.push(`[指定包含]\n${includeBlocks.join('\n')}`)

  if (resolved.length > 0) {
    const related: Array<{ file: PFile; reason: string }> = []
    for (const ref of resolved) {
      for (const item of relatedFiles(current, files, ref.file, resolved)) {
        if (!related.some((entry) => entry.file.rel === item.file.rel)) related.push(item)
      }
    }
    const relatedBlocks = related.slice(0, 6).map(({ file, reason }) => {
      included.add(file.rel)
      const text = cachedRead(file.abs)
      return `--- ${file.rel} ---\n[${reason}]\n${text === null ? '读取失败。' : numberedLines(text)}`
    })
    if (relatedBlocks.length) parts.push(`[报错相关调用文件]\n${relatedBlocks.join('\n\n')}`)
  }

  const codeFiles = files.filter((f) => !included.has(f.rel) && (f.kind === 'code' || (fullDiagnosis && isTextProjectFile(f))))
  const queryTokens = tokens(`${opts.question} ${opts.selection}`)
  const codeBlocks: string[] = []
  let codeChars = 0
  if (fullDiagnosis || opts.mode === 'all') {
    for (let index = 0; index < codeFiles.length; index += 1) {
      await pauseForCancellation(index, opts.signal)
      const f = codeFiles[index]
      const text = cachedRead(f.abs)
      if (text === null) continue
      codeBlocks.push(`--- ${f.rel} ---\n${text}`)
    }
  } else {
    const scored: Array<{ f: PFile; score: number; text: string }> = []
    for (let index = 0; index < codeFiles.length; index += 1) {
      await pauseForCancellation(index, opts.signal)
      const f = codeFiles[index]
      const text = cachedRead(f.abs)
      if (text === null) continue
      const lower = text.toLowerCase()
      const relLower = f.rel.toLowerCase()
      let score = 0
      for (const t of queryTokens) {
        if (relLower.includes(t)) score += 3
        if (lower.includes(t)) score += 1
      }
      if (score > 0) scored.push({ f, score, text })
    }
    scored.sort((a, b) => b.score - a.score)
    for (const item of scored.slice(0, RETRIEVE_TOP)) {
      if (codeChars + item.text.length > RETRIEVE_BUDGET) continue
      codeChars += item.text.length
      codeBlocks.push(`--- ${item.f.rel} ---\n${item.text}`)
    }
  }
  if (codeBlocks.length) parts.push(`[${fullDiagnosis ? '全盘源码、配置与依赖' : '相关代码'}]\n${codeBlocks.join('\n')}`)

  if (referenceRoot) {
    const curMap = new Map<string, string>()
    for (let index = 0; index < files.length; index += 1) {
      await pauseForCancellation(index, opts.signal)
      const f = files[index]
      if (!isTextProjectFile(f)) continue
      const text = cachedRead(f.abs)
      if (text !== null) curMap.set(f.rel, hash(text))
    }
    const missing: string[] = []
    const changed: string[] = []
    const refConfigBlocks: string[] = []
    const refEvidenceBlocks: string[] = []
    for (let index = 0; index < refFiles.length; index += 1) {
      await pauseForCancellation(index, opts.signal)
      const rf = refFiles[index]
      if (!isTextProjectFile(rf)) continue
      const curHash = curMap.get(rf.rel)
      const refText = cachedRead(rf.abs)
      if (curHash === undefined) {
        missing.push(rf.rel)
        if (!fullDiagnosis && rf.kind === 'config' && refText !== null && !referenceEvidenceFiles.has(rf.rel.toLowerCase())) {
          refConfigBlocks.push(`--- 参考 ${rf.rel}（当前缺少） ---\n${refText}`)
        }
        if (fullDiagnosis && isTextProjectFile(rf) && refText !== null) {
          refEvidenceBlocks.push(`--- 参考 ${rf.rel}（当前缺少，完整内容） ---\n${refText}`)
        }
      } else if (refText !== null && curHash !== hash(refText)) {
        changed.push(rf.rel)
        if (!fullDiagnosis && rf.kind === 'config' && refText !== null && !referenceEvidenceFiles.has(rf.rel.toLowerCase())) {
          refConfigBlocks.push(`--- 参考 ${rf.rel}（与当前不同） ---\n${refText}`)
        }
        if (fullDiagnosis && isTextProjectFile(rf) && refText !== null) {
          refEvidenceBlocks.push(`--- 参考 ${rf.rel}（与当前不同，完整内容；当前内容见上方全盘资料） ---\n${refText}`)
        }
      }
    }
    info.missing = missing.slice(0, DIFF_LIST_MAX)
    info.changed = changed.slice(0, DIFF_LIST_MAX)
    const listedMissing = fullDiagnosis ? missing : missing.slice(0, DIFF_LIST_MAX)
    const listedChanged = fullDiagnosis ? changed : changed.slice(0, DIFF_LIST_MAX)
    const diffLines: string[] = []
    if (missing.length) diffLines.push(`参考有而当前缺少（${missing.length}）：${listedMissing.join(', ')}`)
    if (changed.length) diffLines.push(`两边内容不同（${changed.length}）：${listedChanged.join(', ')}`)
    if (diffLines.length) parts.push(`[与参考项目差异]\n${diffLines.join('\n')}`)
    if (refConfigBlocks.length) parts.push(`[参考配置摘录]\n${refConfigBlocks.join('\n')}`)
    if (refEvidenceBlocks.length) parts.push(`[参考项目差异完整内容]\n${refEvidenceBlocks.join('\n\n')}`)
  }

  info.ok = true
  return { text: redactSecrets(parts.join('\n\n')), info }
}
