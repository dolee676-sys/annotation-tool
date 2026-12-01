export interface BuildLike {
  ran: boolean
  display?: string
  error?: string
  output: string
  exitCode: number | null
}

export function formatCompileOutput(build: BuildLike): string {
  return [
    build.display ? `编译命令：${build.display}` : '',
    build.error ?? '',
    build.output,
    `编译退出码：${build.exitCode ?? 'unknown'}`
  ]
    .filter(Boolean)
    .join('\n')
}

export function formatDiagnosisOutput(build: BuildLike): string {
  return [
    build.display ? `编译命令：${build.display}` : '',
    build.error ?? '',
    build.output,
    build.ran ? `编译退出码：${build.exitCode ?? 'unknown'}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

export function projectFailureBlock(fullCheck: boolean): string {
  return fullCheck
    ? '【全盘诊断失败】\n项目编译或资料读取失败。不要假装已经完成全盘诊断；先说明失败原因，再给出不依赖项目文件的临时判断，并请用户检查项目路径、构建工具和文件权限。'
    : '【项目资料读取失败】\n当前项目资料未能读取。不要假装已经看过文件；先说明缺少资料，再给出不依赖项目文件的临时判断，并请用户检查项目路径和文件权限。'
}
