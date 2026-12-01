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
