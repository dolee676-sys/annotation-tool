import assert from 'node:assert/strict'
import test from 'node:test'
import { programmingProjectBlock, type ProjectFlowDeps } from '../src/main/projectFlow.ts'
import type { ActiveAnnotation } from '../src/main/panelState.ts'
import type { SettingsStore } from '../src/main/settings.ts'
import type { WindowManager } from '../src/main/windows.ts'

const annotation = (overrides: Partial<ActiveAnnotation> = {}): ActiveAnnotation =>
  ({
    mode: 'ask',
    text: '选中文字',
    domain: 'programming',
    diagnosing: false,
    diagnosisController: null,
    ...overrides
  }) as ActiveAnnotation

const settings = {
  getProvider: () => ({ id: 'p', name: '云端', baseUrl: 'https://api.example.com' })
} as unknown as SettingsStore

function setup(
  options: {
    confirm?: boolean
    build?: ProjectFlowDeps['runBuild']
    context?: ProjectFlowDeps['buildContext']
    active?: ActiveAnnotation
  } = {}
) {
  const messages: Array<{ channel: string; payload: unknown }> = []
  const errors: string[] = []
  const a = options.active ?? annotation()
  const deps: ProjectFlowDeps = {
    settings,
    windows: {
      sendPanel: (channel: string, payload: unknown) => messages.push({ channel, payload })
    } as unknown as WindowManager,
    mt: (key) => key,
    getActive: () => a,
    sendPanelError: (message) => errors.push(message),
    confirmCloud: async () => options.confirm ?? true,
    runBuild: options.build,
    buildContext: options.context
  } as ProjectFlowDeps
  return { deps, a, messages, errors }
}

const buildOk = {
  ran: true,
  display: 'mvn test',
  output: 'BUILD SUCCESS',
  error: undefined,
  exitCode: 0
}

test('普通检索读取项目资料，不编译', async () => {
  let buildCalls = 0
  const { deps, a, messages } = setup({
    build: (async () => {
      buildCalls += 1
      return buildOk
    }) as never,
    context: (async (payload: { mode: string; buildOutput: string }) => {
      assert.equal(payload.mode, 'retrieve')
      assert.equal(payload.buildOutput, '')
      return { text: '项目资料' }
    }) as never
  })
  const text = await programmingProjectBlock(
    deps,
    a,
    { currentProjectPath: 'C:/p', referenceProjectPath: '', projectInclude: [], defaultProviderId: 'p' } as never,
    '为什么报错',
    '选中'
  )
  assert.equal(text, '项目资料')
  assert.equal(buildCalls, 0)
  assert.equal(a.diagnosing, false)
  assert.equal(a.diagnosisController, null)
  assert.deepEqual(messages.map((item) => item.channel), ['panel:diagnosis', 'panel:diagnosis'])
})

test('轻量检查先编译，并把输出传给项目检索', async () => {
  const { deps, a } = setup({
    build: (async (_path: string, options: { confirmBuild?: () => boolean }) => {
      assert.equal(options.confirmBuild?.(), true)
      return buildOk
    }) as never,
    context: (async (payload: { buildOutput: string }) => {
      assert.match(payload.buildOutput, /编译命令：mvn test/)
      assert.match(payload.buildOutput, /BUILD SUCCESS/)
      return { text: '带编译资料' }
    }) as never
  })
  const text = await programmingProjectBlock(
    deps,
    a,
    { currentProjectPath: 'C:/p', referenceProjectPath: '', projectInclude: [], defaultProviderId: 'p' } as never,
    '报错',
    '选中',
    [],
    true
  )
  assert.equal(text, '带编译资料')
})

test('轻量检查：未识别可编译项目时把原因交给检索，而不是静默跳过', async () => {
  const { deps, a } = setup({
    build: (async () => ({
      kind: null,
      ran: false,
      success: false,
      timedOut: false,
      exitCode: null,
      output:
        '未识别到可编译的项目：没有找到 pom.xml、build.gradle、带 build 脚本的 package.json 或 tsconfig.json。本轮仅进行全盘源码扫描，没有执行编译。'
    })) as never,
    context: (async (payload: { buildOutput: string }) => {
      assert.match(payload.buildOutput, /未识别到可编译的项目/)
      assert.match(payload.buildOutput, /package\.json/)
      // 没跑编译就不能出现退出码，否则模型会以为编译过且失败了
      assert.doesNotMatch(payload.buildOutput, /编译退出码/)
      return { text: '带原因的检索' }
    }) as never
  })
  const text = await programmingProjectBlock(
    deps,
    a,
    { currentProjectPath: 'C:/p', referenceProjectPath: '', projectInclude: [], defaultProviderId: 'p' } as never,
    '为什么报错',
    '选中',
    [],
    true
  )
  assert.equal(text, '带原因的检索')
})

test('轻量检查：编辑器能找到但命令不在 PATH 时也保留原因与命令', async () => {
  const { deps, a } = setup({
    build: (async () => ({
      kind: 'npm',
      ran: false,
      success: false,
      timedOut: false,
      exitCode: null,
      display: 'npm run build',
      output: '没有在 PATH 中找到 npm，本轮不执行编译；请安装后重试。',
      error: '没有在 PATH 中找到 npm，本轮不执行编译；请安装后重试。'
    })) as never,
    context: (async (payload: { buildOutput: string }) => {
      assert.match(payload.buildOutput, /编译命令：npm run build/)
      assert.match(payload.buildOutput, /没有在 PATH 中找到 npm/)
      assert.doesNotMatch(payload.buildOutput, /编译退出码/)
      return { text: '带命令的检索' }
    }) as never
  })
  const text = await programmingProjectBlock(
    deps,
    a,
    { currentProjectPath: 'C:/p', referenceProjectPath: '', projectInclude: [], defaultProviderId: 'p' } as never,
    '为什么报错',
    '选中',
    [],
    true
  )
  assert.equal(text, '带命令的检索')
})

test('取消检查会退出并发送取消提示', async () => {
  const target = annotation({ mode: 'annotate' })
  const { deps, a, errors } = setup({
    active: target,
    build: (async () => {
      target.diagnosisController?.abort()
      return buildOk
    }) as never
  })
  const text = await programmingProjectBlock(
    deps,
    a,
    { currentProjectPath: 'C:/p', referenceProjectPath: '', projectInclude: [], defaultProviderId: 'p' } as never,
    '报错',
    '选中',
    [],
    true
  )
  assert.equal(text, '')
  assert.deepEqual(errors, ['已取消本次检查'])
  assert.equal(a.diagnosing, false)
})

test('全盘诊断需要云端确认，拒绝时不读取项目', async () => {
  let contextCalls = 0
  const { deps, a, errors } = setup({
    confirm: false,
    context: (async () => {
      contextCalls += 1
      return { text: '不应读取' }
    }) as never
  })
  const text = await programmingProjectBlock(
    deps,
    a,
    { currentProjectPath: 'C:/p', referenceProjectPath: '', projectInclude: [], defaultProviderId: 'p' } as never,
    '',
    '选中',
    [],
    false,
    true
  )
  assert.equal(text, '')
  assert.equal(contextCalls, 0)
  assert.deepEqual(errors, ['已取消全盘诊断'])
})

test('全盘诊断编译后以 all 模式读取并保留编译失败信息', async () => {
  const { deps, a } = setup({
    build: (async () => ({
      ran: true,
      display: 'mvn test',
      output: '',
      error: '编译失败',
      exitCode: 1
    })) as never,
    context: (async (payload: { mode: string; fullDiagnosis?: boolean; buildOutput: string }) => {
      assert.equal(payload.mode, 'all')
      assert.equal(payload.fullDiagnosis, true)
      assert.match(payload.buildOutput, /编译失败/)
      assert.match(payload.buildOutput, /编译退出码：1/)
      return { text: '全盘结果' }
    }) as never
  })
  const text = await programmingProjectBlock(
    deps,
    a,
    { currentProjectPath: 'C:/p', referenceProjectPath: '', projectInclude: [], defaultProviderId: 'p' } as never,
    '',
    '选中',
    [],
    false,
    true
  )
  assert.equal(text, '全盘结果')
})

test('读取异常返回明确的失败说明并清理诊断状态', async () => {
  const { deps, a } = setup({
    context: (async () => {
      throw new Error('磁盘失败')
    }) as never
  })
  const retrieve = await programmingProjectBlock(
    deps,
    a,
    { currentProjectPath: 'C:/p', referenceProjectPath: '', projectInclude: [], defaultProviderId: 'p' } as never,
    '',
    '选中'
  )
  assert.match(retrieve, /项目资料读取失败/)
  assert.equal(a.diagnosing, false)

  const fullTarget = annotation()
  const fullSetup = setup({
    active: fullTarget,
    context: (async () => {
      throw new Error('磁盘失败')
    }) as never
  })
  const full = await programmingProjectBlock(
    fullSetup.deps,
    fullTarget,
    { currentProjectPath: 'C:/p', referenceProjectPath: '', projectInclude: [], defaultProviderId: 'p' } as never,
    '',
    '选中',
    [],
    false,
    true
  )
  assert.match(full, /全盘诊断失败/)
})
