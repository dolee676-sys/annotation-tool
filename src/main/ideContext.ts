import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join, normalize } from 'node:path'

const IDE_PATTERN =
  /(idea|pycharm|webstorm|phpstorm|goland|clion|rider|datagrip|androidstudio)(64)?(\.exe)?$/i

export function isIdeProgram(programName: string): boolean {
  return IDE_PATTERN.test(programName || '')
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

function titleProject(windowTitle: string): string {
  const parts = normalizeTitle(windowTitle).split(/\s+[–-]\s+/)
  return parts[0]?.trim() || ''
}

function titleFile(windowTitle: string): string {
  const parts = normalizeTitle(windowTitle).split(/\s+[–-]\s+/)
  if (parts.length < 2) return ''
  return basename(parts[parts.length - 1].replace(/\[[^\]]*\]/g, '').trim())
}

function chooseProject(windowTitle: string, projects: RecentProject[]): string | null {
  const title = normalizeTitle(windowTitle)
  const exact = projects.find((project) => normalizeTitle(project.title) === title)
  if (exact) return exact.path
  const name = titleProject(title)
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
  extraRoots: string[] = []
): Promise<IdeFileContext | null> {
  if (!isIdeProgram(programName) || !selected.trim()) return null
  const roots: string[] = []
  const matched = windowTitle.trim() ? chooseProject(windowTitle, recentProjects()) : null
  if (matched) roots.push(matched)
  for (const root of extraRoots) {
    const trimmed = root?.trim()
    if (trimmed && existsSync(trimmed) && !roots.includes(trimmed)) roots.push(trimmed)
  }
  const fileName = titleFile(windowTitle)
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
  extraRoots: string[] = []
): Promise<string | null> {
  return (await readIdeFileContext(programName, windowTitle, selected, chars, extraRoots))?.text ?? null
}