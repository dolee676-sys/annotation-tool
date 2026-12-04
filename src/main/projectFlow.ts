import { buildProjectContext } from './projectContext.ts'
import { runProjectBuild } from './projectBuild.ts'
import { shouldNotifyScanCancel } from './annotationFlowLogic.ts'
import {
  formatCompileOutput,
  formatDiagnosisOutput,
  projectFailureBlock
} from './projectFlowLogic.ts'
import type { ActiveAnnotation } from './panelState.ts'
import type { SettingsStore, StoredProvider } from './settings.ts'
import type { WindowManager } from './windows.ts'

export interface ProjectFlowDeps {
  settings: SettingsStore
  windows: WindowManager
  mt: (key: string, params?: Record<string, string | number>) => string
  getActive: () => ActiveAnnotation | null
  sendPanelError: (message: string) => void
  confirmCloud: (provider: StoredProvider | undefined) => Promise<boolean>
  runBuild?: typeof runProjectBuild
  buildContext?: typeof buildProjectContext
}

async function runBuildWithConfirmation(
  deps: ProjectFlowDeps,
  projectPath: string,
  options: { timeoutMs?: number; signal?: AbortSignal }
): Promise<Awaited<ReturnType<typeof runProjectBuild>>> {
  // 用户明确要求编译不再弹确认，直接默许；风险由用户承担。
  return (deps.runBuild ?? runProjectBuild)(projectPath, {
    ...options,
    confirmBuild: () => true
  })
}

export async function programmingProjectBlock(
  deps: ProjectFlowDeps,
  a: ActiveAnnotation,
  s: ReturnType<SettingsStore['get']>,
  question: string,
  selection: string,
  attachments: string[] = [],
  compileCheck = false,
  fullCheck = false,
  followUp = false
): Promise<string> {
  const { windows, mt } = deps
  const files = a.ideFilePath
    ? Array.from(new Set([...attachments, a.ideFilePath]))
    : attachments
  const notifyScanCancel = (): void => {
    if (deps.getActive() !== a) return
    if (a.diagnosisController !== controller) return
    if (shouldNotifyScanCancel(a.mode, followUp)) deps.sendPanelError(mt('已取消本次检查'))
  }
  // 扫描期间必须占用 diagnosing：智能检索分支此前不占，输入框仍可用，
  // 用户能并发触发第二次扫描，两个结果互相覆盖。
  const controller = new AbortController()
  a.diagnosing = true
  a.diagnosisController = controller
  try {
    let buildOutput = ''
    if (!fullCheck) {
      windows.sendPanel('panel:diagnosis', {
        message: compileCheck ? mt('正在编译项目…') : mt('正在读取项目资料…')
      })
      if (compileCheck) {
        const build = await runBuildWithConfirmation(deps, s.currentProjectPath, {
          signal: controller.signal,
          timeoutMs: 120_000
        })
        if (controller.signal.aborted || deps.getActive() !== a) {
          if (controller.signal.aborted) notifyScanCancel()
          return ''
        }
        // 未识别到可编译项目、或编译器不在 PATH 时 ran=false，但 output 里写的正是「为什么没编译」。
        // 只判断 ran 会把这句原因丢掉，用户点闪电后只看到「正在编译项目…」闪一下，无从自查。
        if (build.ran || build.output) {
          buildOutput = [
            build.display ? `编译命令：${build.display}` : '',
            build.error ?? '',
            build.output,
            build.ran ? `编译退出码：${build.exitCode ?? 'unknown'}` : ''
          ].filter(Boolean).join('\n')
        }
        windows.sendPanel('panel:diagnosis', { message: mt('正在读取项目资料…') })
      }
      const { text } = await (deps.buildContext ?? buildProjectContext)({
        currentPath: s.currentProjectPath,
        referencePath: s.referenceProjectPath,
        include: s.projectInclude,
        mode: 'retrieve',
        buildOutput,
        question,
        selection,
        attachments: files,
        signal: controller.signal
      })
      return text
    }

    if (!(await deps.confirmCloud(deps.settings.getProvider(s.defaultProviderId)))) {
      deps.sendPanelError(mt('已取消全盘诊断'))
      return ''
    }
    windows.sendPanel('panel:diagnosis', { message: mt('正在编译项目…') })
    const build = await runBuildWithConfirmation(deps, s.currentProjectPath, {
      signal: controller.signal
    })
    if (controller.signal.aborted || deps.getActive() !== a) {
      if (controller.signal.aborted) notifyScanCancel()
      return ''
    }
    buildOutput = [
      build.display ? `编译命令：${build.display}` : '',
      build.error ?? '',
      build.output,
      build.ran ? `编译退出码：${build.exitCode ?? 'unknown'}` : ''
    ].filter(Boolean).join('\n')

    windows.sendPanel('panel:diagnosis', { message: mt('正在扫描整个项目…') })
    const { text } = await (deps.buildContext ?? buildProjectContext)({
      currentPath: s.currentProjectPath,
      referencePath: s.referenceProjectPath,
      include: s.projectInclude,
      mode: 'all',
      fullDiagnosis: true,
      buildOutput,
      question,
      selection,
      attachments: files,
      signal: controller.signal
    })
    if (controller.signal.aborted || deps.getActive() !== a) {
      if (controller.signal.aborted) notifyScanCancel()
      return ''
    }
    windows.sendPanel('panel:diagnosis', { message: mt('正在分析根因…') })
    return text
  } catch {
    if (controller.signal.aborted) {
      notifyScanCancel()
      return ''
    }
    return fullCheck
      ? '【全盘诊断失败】\n项目编译或资料读取失败。不要假装已经完成全盘诊断；先说明失败原因，再给出不依赖项目文件的临时判断，并请用户检查项目路径、构建工具和文件权限。'
      : '【项目资料读取失败】\n当前项目资料未能读取。不要假装已经看过文件；先说明缺少资料，再给出不依赖项目文件的临时判断，并请用户检查项目路径和文件权限。'
  } finally {
    if (a.diagnosisController === controller) {
      a.diagnosing = false
      a.diagnosisController = null
      try {
        windows.sendPanel('panel:diagnosis', { message: '' })
      } catch {
        /* 面板可能已关闭 */
      }
    }
  }
}
