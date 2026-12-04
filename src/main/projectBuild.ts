import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { powershellRuntime } from './powershellRuntime.ts'

export type ProjectBuildKind = 'maven' | 'gradle' | 'npm'

export interface ProjectBuildCommand {
  kind: ProjectBuildKind
  command: string
  args: string[]
  display: string
  wrapper: boolean
  /**
   * 是否必须让用户确认后再执行。
   *
   * npm 的 `build` 脚本来自项目自身的 package.json，`prebuild`/`postbuild` 可以是任意命令，
   * 所以和 wrapper 一样属于「执行项目里别人写的代码」，必须走确认；但 `wrapper=false`
   * 又必须保留（npm/npx 不在 PATH 之外的项目内脚本范畴，resolveBuildCommand 仍按 PATH 解析）。
   */
  needsConfirm?: boolean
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

  // npm：有 build 脚本就跑脚本，否则退回类型检查（前端项目最常见的「编译」就是 tsc）。
  const npmBuild = detectNpmBuild(projectPath)
  if (npmBuild) return npmBuild

  return null
}

/** 读 package.json 里的 scripts.build；文件缺失/JSON 坏/脚本缺失都返回空。 */
function readNpmBuildScript(projectPath: string): string {
  const packageJson = join(projectPath, 'package.json')
  if (!existsSync(packageJson)) return ''
  try {
    const parsed = JSON.parse(readFileSync(packageJson, 'utf8')) as { scripts?: unknown }
    const scripts = parsed?.scripts
    if (!scripts || typeof scripts !== 'object') return ''
    const build = (scripts as Record<string, unknown>).build
    return typeof build === 'string' ? build.trim() : ''
  } catch {
    return ''
  }
}

function detectNpmBuild(projectPath: string): ProjectBuildCommand | null {
  if (readNpmBuildScript(projectPath)) {
    return {
      kind: 'npm',
      command: 'npm',
      args: ['run', 'build'],
      display: 'npm run build',
      wrapper: false,
      needsConfirm: true
    }
  }
  if (existsSync(join(projectPath, 'tsconfig.json'))) {
    return {
      kind: 'npm',
      command: 'npx',
      args: ['tsc', '--noEmit'],
      display: 'npx tsc --noEmit',
      wrapper: false,
      needsConfirm: true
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

interface ProcessNode {
  ProcessId?: number
  ParentProcessId?: number
}

/** 按父子关系收集 rootPid 的全部子孙（含隔代），顺序不保证，调用方负责自底向上。 */
export function collectDescendantPids(nodes: ProcessNode[], rootPid: number): number[] {
  const childrenOf = new Map<number, number[]>()
  for (const node of nodes) {
    const pid = node.ProcessId
    const parent = node.ParentProcessId
    if (typeof pid !== 'number' || typeof parent !== 'number') continue
    const list = childrenOf.get(parent)
    if (list) list.push(pid)
    else childrenOf.set(parent, [pid])
  }
  const result: number[] = []
  const stack = [...(childrenOf.get(rootPid) ?? [])]
  while (stack.length > 0) {
    const pid = stack.pop() as number
    result.push(pid)
    const kids = childrenOf.get(pid)
    if (kids) stack.push(...kids)
  }
  return result
}

function taskkill(pid: number, tree = false): void {
  const args = tree ? ['/PID', String(pid), '/T', '/F'] : ['/PID', String(pid), '/F']
  const killer = spawn('taskkill', args, {
    windowsHide: true,
    stdio: 'ignore'
  })
  killer.on('error', () => {
    /* 进程可能已自行退出 */
  })
}

/**
 * Windows 下停止整棵编译进程树。
 *
 * 不能只依赖 `taskkill /T /F`：实测它只杀到 java 一层，
 * `mvn.cmd → java → cmd/ping` 里的孙进程会留下孤儿继续跑完，
 * 于是「取消编译」后构建产物照样生成（selftest 的 marker.txt 就是这么漏的）。
 *
 * 因此先取一次全量父子快照（此时链还完整），再自底向上逐个强杀，
 * 避免父进程先死、子进程被 reparent 后失去关联。
 *
 * 快照走常驻 PowerShell runtime 的 `proctree`：用户划词打开面板时 runtime 已被预热，
 * 取消编译通常几十毫秒就能拿到；冷态最多等 2.5 秒，3 秒后仍拿不到就用 taskkill /T /F 止损，
 * 绝不能出现「点了取消但编译一直跑」。
 */
function killBuildTree(
  child: ReturnType<typeof spawn>,
  snapshotProcesses?: () => Promise<ProcessNode[]>
): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return
  const rootPid = child.pid
  if (process.platform !== 'win32') {
    child.kill('SIGTERM')
    return
  }
  let fallbackUsed = false
  /** 快照失败/超时/为空时的兜底：用系统命令整树强杀，保证「取消」至少能停掉已知子树。 */
  const runFallback = (): void => {
    if (fallbackUsed) return
    fallbackUsed = true
    const killer = spawn('taskkill', ['/pid', String(rootPid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore'
    })
    killer.on('error', () => child.kill())
  }
  const fallbackTimer = setTimeout(runFallback, 3000)
  fallbackTimer.unref()
  const provider = snapshotProcesses ?? (() => powershellRuntime.queryProcessTree(2500))
  // 包一层 Promise.resolve：注入的 provider 若是同步函数且直接抛错，不加这层会逃出 catch。
  Promise.resolve()
    .then(provider)
    .then((nodes) => {
      clearTimeout(fallbackTimer)
      const descendants = collectDescendantPids(nodes, rootPid)
      // 快照为空说明 runtime 不可用或输出异常，退回系统命令兜底。
      if (descendants.length === 0) {
        runFallback()
        return
      }
      // 自底向上：先叶子后父，父进程先死会让子进程被 reparent 后失联。
      // 每个 PID 都带 /T：快照到终止之间 mvn 可能刚拉起 JVM/子进程，
      // 单杀该 PID 会留下未入快照的孤儿，/T 能顺带带走它当时的子树。
      for (const pid of descendants.reverse()) taskkill(pid, true)
      taskkill(rootPid, true)
    })
    .catch(() => {
      clearTimeout(fallbackTimer)
      runFallback()
    })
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
    /** 测试注入：取进程父子表，用于取消时整树终止；默认走常驻 PowerShell runtime。 */
    snapshotProcesses?: () => Promise<ProcessNode[]>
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
      output:
        '未识别到可编译的项目：没有找到 pom.xml、build.gradle、带 build 脚本的 package.json 或 tsconfig.json。本轮仅进行全盘源码扫描，没有执行编译。'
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
      options.confirmBuild ??
      ((detected.needsConfirm ?? detected.wrapper) ? options.confirmWrapper : undefined)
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
  options: {
    timeoutMs?: number
    signal?: AbortSignal
    snapshotProcesses?: () => Promise<ProcessNode[]>
  }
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
      killBuildTree(child, options.snapshotProcesses)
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
        killBuildTree(child, options.snapshotProcesses)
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
