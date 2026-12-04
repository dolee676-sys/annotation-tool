import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join, normalize } from 'node:path'

const IDE_PATTERN =
  /(idea|pycharm|webstorm|phpstorm|goland|clion|rider|datagrip|androidstudio)(64)?(\.exe)?$/i

/** VSCode 家族（VS Code / Insiders / VSCodium / Cursor）的进程名。 */
const VSCODE_PATTERN = /^(?:Code|Code - Insiders|VSCodium|Cursor)(?:\.exe)?$/i

/** JetBrains 家族的原始判定，语义与历史版本完全一致。 */
export function isJetBrainsProgram(programName: string): boolean {
  return IDE_PATTERN.test(programName || '')
}

export function isVscodeProgram(programName: string): boolean {
  return VSCODE_PATTERN.test(programName || '')
}

/**
 * 「拿不到编辑器文本、需要按窗口标题 + 最近项目 + 磁盘回落」的 IDE 判定。
 *
 * 2026-12 加入 VSCode 家族时，放宽放在这里而不是调用点：生产侧的闸门是
 * `annotationFlow.ts` 里的 `deps.isIdeProgram(sel.programName)`，本次改动范围不允许触碰它，
 * 只有让本函数同时接受 VSCode，VSCode 才会真的走进回落链路。
 * JetBrains 判定继续由 isJetBrainsProgram 承担（IDE_PATTERN 未改），
 * VSCode 的标题解析 / 最近项目读取是独立函数，不会污染 JetBrains 分支。
 */
export function isIdeProgram(programName: string): boolean {
  return isJetBrainsProgram(programName) || isVscodeProgram(programName)
}

interface RecentProject {
  path: string
  title: string
}

function configRoots(): string[] {
  const appData = process.env.APPDATA
  if (!appData) return []
  const root = join(appData, 'JetBrains')
  if (!existsSync(root)) return []
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          /^(IntelliJIdea|PyCharm|WebStorm|PhpStorm|GoLand|CLion|Rider|DataGrip|AndroidStudio)/i.test(
            entry.name
          )
      )
      .map((entry) => join(root, entry.name))
  } catch {
    return []
  }
}

function unescapeXml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
}

function recentProjects(): RecentProject[] {
  const found: RecentProject[] = []
  for (const root of configRoots()) {
    const file = join(root, 'options', 'recentProjects.xml')
    if (!existsSync(file)) continue
    let xml = ''
    try {
      xml = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const entryRe = /<entry key="([^"]+)">([\s\S]*?)<\/entry>/g
    let match: RegExpExecArray | null
    while ((match = entryRe.exec(xml))) {
      const title = /<RecentProjectMetaInfo[^>]*frameTitle="([^"]*)"/.exec(match[2])?.[1]
      if (!title) continue
      let projectPath = unescapeXml(match[1])
      if (projectPath.startsWith('$USER_HOME$')) {
        projectPath = (process.env.USERPROFILE || '') + projectPath.slice('$USER_HOME$'.length)
      }
      projectPath = normalize(projectPath)
      if (!existsSync(projectPath)) continue
      found.push({ path: projectPath, title: unescapeXml(title).replace(/^\*/, '').trim() })
    }
  }
  return found
}

function normalizeTitle(value: string): string {
  return value.replace(/^\*/, '').replace(/\s+/g, ' ').trim()
}

/** VSCode 家族在 %APPDATA% 下的目录名。 */
const VSCODE_APP_DIRS = ['Code', 'Code - Insiders', 'VSCodium', 'Cursor']

/**
 * 把 `file:///c%3A/Users/x/proj` 这类 URI 还原成 Windows 本地路径。
 * 不是 file 协议、编码坏掉、内容为空时返回 null（调用方跳过该条目）。
 */
function fileUriToPath(uri: string): string | null {
  if (typeof uri !== 'string') return null
  const trimmed = uri.trim()
  if (!/^file:\/\//i.test(trimmed)) return null
  let decoded = ''
  try {
    decoded = decodeURIComponent(trimmed.slice('file://'.length))
  } catch {
    return null
  }
  const withoutLeadingSlash = decoded.replace(/^\/+/, '')
  if (!withoutLeadingSlash) return null
  if (process.platform !== 'win32') return normalize(`/${withoutLeadingSlash}`)
  return normalize(withoutLeadingSlash.replace(/\//g, '\\'))
}

/**
 * 读 VSCode 家族的最近工作区。
 *
 * VSCode 把「最近打开」持久化在 `<APPDATA>/<应用>/User/globalStorage/storage.json` 的
 * `windowsState.openedWindows` 里：单目录窗口给 `folder`，多根工作区给 `workspace`
 * （指向 .code-workspace 文件，取它所在目录当项目根）。
 *
 * @param storageFiles 测试注入的 storage.json 路径列表；不传则扫描真实 %APPDATA%。
 *                     任何单个文件的读/解析失败都只跳过该文件，不抛错。
 */
export function vscodeRecentProjects(storageFiles?: string[]): RecentProject[] {
  const files = storageFiles ?? vscodeStorageFiles()
  const found: RecentProject[] = []
  const seen = new Set<string>()
  for (const file of files) {
    if (!file || !existsSync(file)) continue
    let raw = ''
    try {
      raw = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    let openedWindows: unknown
    try {
      const parsed = JSON.parse(raw) as { windowsState?: { openedWindows?: unknown } }
      openedWindows = parsed?.windowsState?.openedWindows
    } catch {
      continue
    }
    if (!Array.isArray(openedWindows)) continue
    for (const entry of openedWindows) {
      if (!entry || typeof entry !== 'object') continue
      const record = entry as { folder?: unknown; workspace?: unknown }
      for (const candidate of [record.folder, record.workspace]) {
        if (typeof candidate !== 'string') continue
        const resolvedPath = fileUriToPath(candidate)
        if (!resolvedPath) continue
        const projectPath = normalize(
          /\.code-workspace$/i.test(resolvedPath) ? dirname(resolvedPath) : resolvedPath
        )
        if (!existsSync(projectPath) || seen.has(projectPath)) continue
        seen.add(projectPath)
        found.push({ path: projectPath, title: basename(projectPath) })
      }
    }
  }
  return found
}

function vscodeStorageFiles(): string[] {
  const appData = process.env.APPDATA
  if (!appData) return []
  return VSCODE_APP_DIRS.map((name) => join(appData, name, 'User', 'globalStorage', 'storage.json'))
}

/** VSCode 窗口标题尾部的应用名段（` - Visual Studio Code` / ` - Cursor` / ` - VSCodium`）。 */
const VSCODE_TITLE_SUFFIX = /\s+[–-]\s+(?:Visual Studio Code(?: - Insiders)?|VSCodium|Cursor)$/i

/** 去掉「未保存」圆点与应用名后缀，得到 `file.js - myapp` 这类纯内容段。 */
function stripVscodeAppSuffix(windowTitle: string): string {
  return normalizeTitle(windowTitle)
    .replace(/^[●•·]\s*/, '')
    .replace(VSCODE_TITLE_SUFFIX, '')
    .trim()
}

function vscodeTitleParts(windowTitle: string): string[] {
  return stripVscodeAppSuffix(windowTitle)
    .split(/\s+[–-]\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
}

/**
 * VSCode 标题 → 项目名。
 * `file.js - myapp - Visual Studio Code` → `myapp`；无文件时 `myapp - Visual Studio Code` → `myapp`。
 */
export function vscodeTitleProject(windowTitle: string): string {
  const parts = vscodeTitleParts(windowTitle)
  return parts.length > 0 ? parts[parts.length - 1] : ''
}

/**
 * VSCode 标题 → 文件名。
 * 与 JetBrains 相反：VSCode 的文件名在第一段，项目名在最后一段。
 * 只有项目名（没打开文件）时返回空串。
 */
export function vscodeTitleFile(windowTitle: string): string {
  const parts = vscodeTitleParts(windowTitle)
  if (parts.length < 2) return ''
  return basename(parts[0])
}

function titleProject(windowTitle: string): string {
  const parts = normalizeTitle(windowTitle).split(/\s+[–-]\s+/)
  return parts[0]?.trim() || ''
}

function titleFile(windowTitle: string): string {
  const parts = normalizeTitle(windowTitle).split(/\s+[–-]\s+/)
  if (parts.length < 2) return ''
  return basename(parts[parts.length - 1].replace(/\[[^\]]*\]/g, '').trim())
}

function chooseProject(
  windowTitle: string,
  projects: RecentProject[],
  readProjectName: (title: string) => string = titleProject
): string | null {
  const title = normalizeTitle(windowTitle)
  const exact = projects.find((project) => normalizeTitle(project.title) === title)
  if (exact) return exact.path
  const name = readProjectName(title)
  const byName = projects.find((project) => basename(project.path) === name)
  if (byName) return byName.path
  return projects.find((project) => normalizeTitle(project.title).startsWith(`${name} `))?.path || null
}

function walkFiles(root: string, targetName: string, limit = 4000): string[] {
  const found: string[] = []
  const skipDirs = new Set([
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
    'coverage'
  ])
  const stack = [root]
  let seen = 0
  while (stack.length > 0 && seen < limit) {
    const dir = stack.pop() as string
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (seen >= limit) break
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || skipDirs.has(entry.name)) continue
        stack.push(join(dir, entry.name))
        continue
      }
      if (!entry.isFile()) continue
      seen += 1
      if (entry.name === targetName) found.push(join(dir, entry.name))
    }
  }
  return found
}

function extractAround(text: string, selected: string, chars: number): string | null {
  const needle = selected.trim()
  if (!needle) return null
  let index = text.indexOf(needle)
  let length = needle.length
  if (index < 0) {
    let normalized = ''
    const map: number[] = []
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i]
      if (!/\s/.test(char)) {
        normalized += char
        map.push(i)
      }
    }
    const compactNeedle = needle.replace(/\s+/g, '')
    if (!compactNeedle) return null
    const compactIndex = normalized.indexOf(compactNeedle)
    if (compactIndex < 0) return null
    index = map[compactIndex]
    const end = map[Math.min(map.length - 1, compactIndex + compactNeedle.length - 1)]
    length = end - index + 1
  }
  const start = Math.max(0, index - chars)
  const end = Math.min(text.length, index + length + chars)
  return text.slice(start, end)
}

/** 当 IDEA 不向 Windows 暴露编辑器文本时，按窗口标题/最近项目从磁盘读取当前文件。 */
export interface IdeFileContext {
  text: string
  path: string
}

export async function readIdeFileContext(
  programName: string,
  windowTitle: string,
  selected: string,
  chars: number,
  extraRoots: string[] = [],
  /** 测试注入：VSCode storage.json 路径列表；不传则扫描真实 %APPDATA%。 */
  vscodeStorage?: string[]
): Promise<IdeFileContext | null> {
  if (!isIdeProgram(programName) || !selected.trim()) return null
  const vscode = isVscodeProgram(programName)
  const roots: string[] = []
  const matched = windowTitle.trim()
    ? chooseProject(
        windowTitle,
        vscode ? vscodeRecentProjects(vscodeStorage) : recentProjects(),
        vscode ? vscodeTitleProject : titleProject
      )
    : null
  if (matched) roots.push(matched)
  for (const root of extraRoots) {
    const trimmed = root?.trim()
    if (trimmed && existsSync(trimmed) && !roots.includes(trimmed)) roots.push(trimmed)
  }
  const fileName = vscode ? vscodeTitleFile(windowTitle) : titleFile(windowTitle)
  if (roots.length === 0 || !fileName) return null
  for (const project of roots) {
    for (const path of walkFiles(project, fileName)) {
      try {
        const stat = statSync(path)
        if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue
        const context = extractAround(readFileSync(path, 'utf8'), selected, chars)
        if (context) return { text: context, path }
      } catch {
        /* try the next candidate */
      }
    }
  }
  return null
}

export async function readIdeContext(
  programName: string,
  windowTitle: string,
  selected: string,
  chars: number,
  extraRoots: string[] = [],
  vscodeStorage?: string[]
): Promise<string | null> {
  return (
    (await readIdeFileContext(programName, windowTitle, selected, chars, extraRoots, vscodeStorage))
      ?.text ?? null
  )
}