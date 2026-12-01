import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'

export type ProjectBuildKind = 'maven' | 'gradle'

export interface ProjectBuildCommand {
  kind: ProjectBuildKind
  command: string
  args: string[]
  display: string
  wrapper: boolean
}

export interface ProjectBuildResult {
  kind: ProjectBuildKind | null
  ran: boolean
  success: boolean
  timedOut: boolean
  exitCode: number | null
  output: string
  display?: string
  error?: string
}

const BUILD_TIMEOUT_MS = 10 * 60 * 1000

export function detectProjectBuild(projectPath: string): ProjectBuildCommand | null {
  if (!projectPath.trim()) return null
  const mavenWrappers = ['mvnw.cmd', 'mvnw.bat', 'mvnw']
  const mavenWrapper = mavenWrappers.find((name) => existsSync(join(projectPath, name)))
  if (mavenWrapper || existsSync(join(projectPath, 'pom.xml'))) {
    const command = mavenWrapper ?? 'mvn'
    const args = ['-DskipTests', '-Dfile.encoding=UTF-8', 'test-compile']
    return {
      kind: 'maven',
      command,
      args,
      display: [command, ...args].join(' '),
      wrapper: Boolean(mavenWrapper)
    }
  }

  const gradleWrappers = ['gradlew.bat', 'gradlew']
  const gradleWrapper = gradleWrappers.find((name) => existsSync(join(projectPath, name)))
  if (gradleWrapper || existsSync(join(projectPath, 'build.gradle')) || existsSync(join(projectPath, 'build.gradle.kts'))) {
    const command = gradleWrapper ?? 'gradle'
    const args = ['-Dfile.encoding=UTF-8', 'classes', 'testClasses']
    return {
      kind: 'gradle',
      command,
      args,
      display: [command, ...args].join(' '),
      wrapper: Boolean(gradleWrapper)
    }
  }

  return null
}

const WRAPPER_NAMES = /^(?:mvnw|gradlew)(?:\.cmd|\.bat)?$/i

export function resolveBuildCommand(
  command: string,
  projectPath: string,
  env: NodeJS.ProcessEnv = process.env
): { command: string; error?: string } {
  if (WRAPPER_NAMES.test(command)) return { command: join(projectPath, command) }
  // 系统 mvn/gradle 必须按 PATH 解析成绝对路径：Windows 的 cmd 会先查当前目录，
  // 仓库里放一个同名脚本就会抢在系统命令前执行。
  const rawPath = env.PATH ?? env.Path ?? ''
  const exts = process.platform === 'win32' ? ['.cmd', '.bat', '.exe', ''] : ['']
  for (const dir of rawPath.split(delimiter)) {
    if (!dir || dir === '.' || !isAbsolute(dir)) continue
    for (const ext of exts) {
      const candidate = join(dir, `${command}${ext}`)
      if (existsSync(candidate)) return { command: candidate }
    }
  }
  return { command, error: `没有在 PATH 中找到 ${command}，本轮不执行编译；请安装后重试。` }
}

function killBuildTree(child: ReturnType<typeof spawn>): void {  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore'
    })
    killer.on('error', () => child.kill())
    return
  }
  child.kill('SIGTERM')
}

export function decodeProjectBuildOutput(output: Buffer): string {
  const utf8 = output.toString('utf8')
  if (!utf8.includes('\uFFFD')) return utf8
  try {
    const gbk = new TextDecoder('gbk').decode(output)
    return gbk.includes('\uFFFD') ? utf8 : gbk
  } catch {
    return utf8
  }
}

export function runProjectBuild(
  projectPath: string,
  options: {
    timeoutMs?: number
    signal?: AbortSignal
    confirmWrapper?: (command: string, projectPath: string) => boolean | Promise<boolean>
    confirmBuild?: (
      command: string,
      projectPath: string,
      wrapper: boolean
    ) => boolean | Promise<boolean>
  } = {}
): Promise<ProjectBuildResult> {
  const detected = detectProjectBuild(projectPath)
  if (!detected) {
    return Promise.resolve({
      kind: null,
      ran: false,
      success: false,
      timedOut: false,
      exitCode: null,
      output: '未识别到 Maven 或 Gradle 项目；本轮仅进行全盘源码扫描，没有执行编译。'
    })
  }

  const resolved = resolveBuildCommand(detected.command, projectPath)
  if (resolved.error) {
    return Promise.resolve({
      kind: detected.kind,
      ran: false,
      success: false,
      timedOut: false,
      exitCode: null,
      output: resolved.error,
      display: detected.display,
      error: resolved.error
    })
  }

  const start = async (): Promise<ProjectBuildResult> => {
    const confirm =
      options.confirmBuild ?? (detected.wrapper ? options.confirmWrapper : undefined)
    if (confirm) {
      let allowed = false
      try {
        allowed = await confirm(resolved.command, projectPath, detected.wrapper)
      } catch {
        allowed = false
      }
      if (!allowed) {
        return {
          kind: detected.kind,
          ran: false,
          success: false,
          timedOut: false,
          exitCode: null,
          output: '已取消执行项目编译。',
          display: resolved.command,
          error: '已取消执行项目编译。'
        }
      }
    }
    return executeBuild(projectPath, detected, resolved.command, options)
  }
  return start()
}

function buildSpawn(command: string, args: string[]): {
  file: string
  args: string[]
  windowsVerbatimArguments?: boolean
} {
  if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(command)) {
    const inner = [`"${command}"`, ...args.map((arg) => `"${arg}"`)].join(' ')
    return {
      file: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', `"${inner}"`],
      windowsVerbatimArguments: true
    }
  }
  return { file: command, args }
}

function executeBuild(
  projectPath: string,
  detected: ProjectBuildCommand,
  command: string,
  options: { timeoutMs?: number; signal?: AbortSignal }
): Promise<ProjectBuildResult> {
  const spawnSpec = buildSpawn(command, detected.args)

  return new Promise((resolveBuild) => {
    const child = spawn(spawnSpec.file, spawnSpec.args, {
      cwd: projectPath,
      windowsHide: true,
      shell: false,
      windowsVerbatimArguments: spawnSpec.windowsVerbatimArguments,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const chunks: Buffer[] = []
    let timedOut = false
    let settled = false
    let abortHandler: (() => void) | null = null

    const finish = (result: Omit<ProjectBuildResult, 'kind' | 'ran' | 'display' | 'output'>): void => {
      if (settled) return
      settled = true
      if (timeout) clearTimeout(timeout)
      if (abortHandler && options.signal) options.signal.removeEventListener('abort', abortHandler)
      resolveBuild({
        kind: detected.kind,
        ran: true,
        display: [command, ...detected.args].join(' '),
        ...result,
        output: decodeProjectBuildOutput(Buffer.concat(chunks))
      })
    }

    const timeout = setTimeout(() => {
      timedOut = true
      killBuildTree(child)
      finish({
        success: false,
        timedOut: true,
        exitCode: child.exitCode,
        error: `编译超过 ${Math.round((options.timeoutMs ?? BUILD_TIMEOUT_MS) / 1000)} 秒，已停止本轮编译。`
      })
    }, options.timeoutMs ?? BUILD_TIMEOUT_MS)

    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', (error) => {
      finish({
        success: false,
        timedOut: false,
        exitCode: child.exitCode,
        error: `无法启动编译命令 ${command}：${error.message}`
      })
    })
    child.on('close', (code) => {
      finish({
        success: !timedOut && code === 0,
        timedOut,
        exitCode: code,
        error: code === 0 ? undefined : `编译命令退出码：${code ?? 'unknown'}`
      })
    })

    if (options.signal) {
      abortHandler = (): void => {
        killBuildTree(child)
        finish({
          success: false,
          timedOut: false,
          exitCode: child.exitCode,
          error: '本轮诊断已取消，编译已停止。'
        })
      }
      if (options.signal.aborted) abortHandler()
      else options.signal.addEventListener('abort', abortHandler, { once: true })
    }
  })
}
