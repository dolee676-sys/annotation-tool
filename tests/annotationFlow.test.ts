/**
 * `src/main/annotationFlow.ts` 的行为测试。
 *
 * 优先级来自真实事故：11-29 ~ 11-30 这条链的失败路径连续翻车三次
 * （请求互斥没挡住导致双卡、abort 后旗标残留、面板没开却派发了请求）。
 * 因此本文件重点守在「守卫必须挡住」与「放行时必须真的派发」两侧，
 * 后者是对照组——没有对照组，「不派发」的断言可能只是空转。
 *
 * 两个技术前提（不改生产代码）：
 * 1. 该文件的相对 import 不带 `.ts` 扩展名（26 处），Node ESM 直接解析失败。
 * 2. 第一行 `import { ... } from 'electron'` 在 Node 下是 CJS，无命名导出。
 * 解法见 ./helpers/moduleResolveHooks.ts 与 ./helpers/electronStub.ts；
 * 因为 hook 必须在加载被测模块之前装好，**被测模块只能用动态 import()**（见下方）。
 */
import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { panelSession } from '../src/main/panelSession.ts'
import type { PanelInit } from '../src/shared/types.ts'
import {
  createAbortSpy,
  createActiveAnnotation,
  createHarness,
  createPanelWindow,
  createProvider,
  createTurn,
  flushAsync,
  type HarnessOptions
} from './helpers/annotationFlowHarness.ts'
import { installModuleResolveHooks } from './helpers/moduleResolveHooks.ts'
import { resetPanelSession } from './helpers/session.ts'

installModuleResolveHooks()
// 必须是动态 import：hook 要在这行之前装好。
const flow = await import('../src/main/annotationFlow.ts')

/**
 * 每条用例都重新 init 一次（坑 1）。
 *
 * `annotationFlow.ts` 把 7 个 deps 存在模块级 let 里，panelSession 也是模块级单例。
 * 所以用例之间必须显式重建，绝不能靠 `beforeEach` 里 init 一次然后继承上一条用例的
 * 会话——那会造出「只有按特定顺序跑才绿」的假绿。这里每条用例自己 freshFlow()。
 */
function freshFlow(options: HarnessOptions = {}) {
  const harness = createHarness(options)
  flow.initAnnotationFlow(harness.deps)
  return harness
}

/** 造一份结构完整的 PanelInit（panelReady / abort 的清场路径会读它）。 */
function pendingInit(overrides: Partial<PanelInit> = {}): PanelInit {
  return {
    mode: 'annotate',
    locale: 'zh-CN',
    text: '被选中的文字',
    programName: 'chrome.exe',
    providerId: 'p',
    providerName: '本地模型',
    model: 'm',
    options: [],
    depth: 'standard',
    domain: 'general',
    fullProjectDiagnosis: false,
    lightCheck: false,
    localOnly: true,
    contextChars: 0,
    contextEnabled: true,
    contextPending: false,
    ...overrides
  }
}

afterEach(() => {
  // 清场顺序：先让 controller 停下并复位会话内的旗标，再把单例会话摘掉。
  flow.abortActiveAnnotation()
  resetPanelSession()
})

test('没有活动会话时所有入口都安全返回且不派发面板指令', async () => {
  const harness = freshFlow()

  assert.equal(flow.getActiveAnnotation(), null)
  assert.equal(await flow.askPanelQuestion('这里为什么报错'), false)
  await flow.startAnnotation()
  assert.equal(flow.regeneratePanel(), false)
  assert.equal(flow.panelReady(), false)
  assert.equal(flow.switchPanelModel('p', 'm'), false)
  flow.setPanelPinned(true)
  flow.abortActiveAnnotation()

  assert.deepEqual(harness.channels(), [])
})

test('没有活动会话时 handleMouseDown 不抛错也不关面板', async () => {
  const harness = freshFlow()

  flow.handleMouseDown({ x: 900, y: 900 })
  // hideChip 是 240ms 的延迟调用，closePanel 是 180ms，等长于两者再断言
  await new Promise((resolve) => setTimeout(resolve, 260))

  assert.equal(harness.windows.closePanelCalls, 0)
  assert.equal(harness.windows.hideChipCalls, 0)
})

test('会话正在请求时追问被拒绝，且完全不派发请求', async () => {
  const harness = freshFlow()
  const active = createActiveAnnotation({ pending: true, runId: 3 })
  panelSession.setActive(active)

  assert.equal(await flow.askPanelQuestion('再解释一下'), false)

  assert.deepEqual(harness.channels(), [])
  // runId 只在 runAnnotationPipeline 里自增，未变化即「根本没走到流水线」
  assert.equal(active.runId, 3)
  assert.equal(active.lastQuestion, undefined)
  assert.equal(active.pending, true)
})

test('会话正在诊断时追问被拒绝，且完全不派发请求', async () => {
  const harness = freshFlow()
  const active = createActiveAnnotation({ diagnosing: true, runId: 5 })
  panelSession.setActive(active)

  assert.equal(await flow.askPanelQuestion('再解释一下'), false)

  assert.deepEqual(harness.channels(), [])
  assert.equal(active.runId, 5)
  assert.equal(active.lastQuestion, undefined)
})

test('追问内容为空或纯空白时直接拒绝，不触碰会话也不派发', async () => {
  const harness = freshFlow()
  const active = createActiveAnnotation({ lastQuestion: '上一问' })
  panelSession.setActive(active)

  assert.equal(await flow.askPanelQuestion('   '), false)

  assert.deepEqual(harness.channels(), [])
  assert.equal(active.runId, 0)
  assert.equal(active.lastQuestion, '上一问')
})

test('互斥解除后追问会真的派发（正面对照）', async () => {
  // providers 默认为空：请求会在校验阶段停下，不会产生任何真实网络调用
  const harness = freshFlow()
  const active = createActiveAnnotation()
  panelSession.setActive(active)

  assert.equal(await flow.askPanelQuestion('这里为什么报错'), true)

  assert.equal(active.runId, 1)
  assert.deepEqual(harness.channels(), ['panel:reset', 'panel:error'])
  const reset = harness.payloadsOf('panel:reset')[0] as Record<string, unknown>
  assert.equal(reset.followUp, true)
  assert.equal(reset.question, '这里为什么报错')
  assert.equal(reset.replaceLast, false)
  assert.deepEqual(reset.files, [])
  assert.equal(active.lastQuestion, '这里为什么报错')
  // 校验失败收尾时 pending 必须归位，否则下一问会被自己的互斥永久挡住
  assert.equal(active.pending, false)
})

test('mode 为 ask 时 startAnnotation 不执行', async () => {
  const harness = freshFlow()
  const active = createActiveAnnotation({ mode: 'ask' })
  panelSession.setActive(active)

  await flow.startAnnotation()

  assert.deepEqual(harness.channels(), [])
  assert.equal(active.runId, 0)
})

test('会话正在请求时 startAnnotation 不执行', async () => {
  const harness = freshFlow()
  const active = createActiveAnnotation({ pending: true })
  panelSession.setActive(active)

  await flow.startAnnotation()

  assert.deepEqual(harness.channels(), [])
  assert.equal(active.runId, 0)
})

test('会话正在诊断时 startAnnotation 不执行', async () => {
  const harness = freshFlow()
  const active = createActiveAnnotation({ diagnosing: true })
  panelSession.setActive(active)

  await flow.startAnnotation()

  assert.deepEqual(harness.channels(), [])
  assert.equal(active.runId, 0)
})

test('abortActiveAnnotation 中止两个 controller 并复位 pending/diagnosing', () => {
  freshFlow()
  const run = createAbortSpy()
  const diagnosis = createAbortSpy()
  const active = createActiveAnnotation({
    pending: true,
    diagnosing: true,
    controller: run.controller,
    diagnosisController: diagnosis.controller
  })
  panelSession.setActive(active)

  flow.abortActiveAnnotation()

  assert.equal(run.aborted(), 1)
  assert.equal(diagnosis.aborted(), 1)
  assert.equal(active.pending, false)
  assert.equal(active.diagnosing, false)
  assert.equal(active.diagnosisController, null)
  // 语义确认：abort 只「清场」，不销毁会话——面板还要把已中止的回答留在屏幕上。
  // 真正的会话摘除由 panelSession.clearIf 负责（下面显式验证这条分工）。
  assert.equal(flow.getActiveAnnotation(), active)
  resetPanelSession()
  assert.equal(flow.getActiveAnnotation(), null)
})

test('abortActiveAnnotation 清掉全盘诊断旗标并通知面板关闭开关', () => {
  const harness = freshFlow()
  const active = createActiveAnnotation({ fullCheck: true })
  panelSession.setActive(active)
  panelSession.setPending(pendingInit({ fullProjectDiagnosis: true }))

  flow.abortActiveAnnotation()

  assert.equal(active.fullCheck, false)
  assert.deepEqual(harness.channels(), ['panel:diagnosis-option'])
  assert.deepEqual(harness.payloadsOf('panel:diagnosis-option'), [{ enabled: false }])
  assert.equal(panelSession.getPending()?.fullProjectDiagnosis, false)
})

test('abortActiveAnnotation 不动已完成的对话轮次和模式（只清旗标）', () => {
  freshFlow()
  const active = createActiveAnnotation({ turns: [createTurn()], lastQuestion: '上一问' })
  panelSession.setActive(active)

  flow.abortActiveAnnotation()

  assert.equal(active.turns.length, 1)
  assert.equal(active.lastQuestion, '上一问')
  assert.equal(active.mode, 'annotate')
})

test('通用域下编程检查项开关返回 false 且不下发指令', () => {
  const harness = freshFlow()
  const active = createActiveAnnotation({ domain: 'general' })
  panelSession.setActive(active)

  assert.equal(flow.setPanelLightCheck(true), false)
  assert.equal(flow.setPanelFullDiagnosis(true), false)

  assert.deepEqual(harness.channels(), [])
  assert.equal(active.lightCheck, false)
  assert.equal(active.fullCheck, false)
})

test('编程域下一次性检查与全盘诊断互斥并下发指令', () => {
  const harness = freshFlow()
  const active = createActiveAnnotation({ domain: 'programming' })
  panelSession.setActive(active)

  assert.equal(flow.setPanelLightCheck(true), true)
  assert.equal(active.lightCheck, true)
  assert.equal(flow.setPanelFullDiagnosis(true), true)
  // 开了全盘诊断必须把一次性检查关掉，否则两个旗标会同时生效
  assert.equal(active.fullCheck, true)
  assert.equal(active.lightCheck, false)

  assert.deepEqual(harness.channels(), [
    'panel:light-check-option',
    'panel:light-check-option',
    'panel:diagnosis-option'
  ])
  assert.deepEqual(harness.payloadsOf('panel:light-check-option'), [
    { enabled: true },
    { enabled: false }
  ])
  assert.deepEqual(harness.payloadsOf('panel:diagnosis-option'), [{ enabled: true }])
})

test('诊断进行中时编程检查项开关被拒绝', () => {
  const harness = freshFlow()
  const active = createActiveAnnotation({ domain: 'programming', diagnosing: true })
  panelSession.setActive(active)

  assert.equal(flow.setPanelLightCheck(true), false)
  assert.equal(flow.setPanelFullDiagnosis(true), false)

  assert.deepEqual(harness.channels(), [])
  assert.equal(active.lightCheck, false)
  assert.equal(active.fullCheck, false)
})

test('switchPanelModel 在无会话、请求中、模型不存在或模型为空时返回 false', () => {
  const harness = freshFlow({ providers: [createProvider()] })

  // 无会话
  assert.equal(flow.switchPanelModel('p', 'm'), false)
  // 请求进行中
  panelSession.setActive(createActiveAnnotation({ pending: true }))
  assert.equal(flow.switchPanelModel('p', 'm'), false)
  // provider 不存在
  panelSession.setActive(createActiveAnnotation())
  assert.equal(flow.switchPanelModel('missing', 'm'), false)
  // 空模型
  assert.equal(flow.switchPanelModel('p', ''), false)

  assert.deepEqual(harness.channels(), [])
  assert.deepEqual(harness.settingsUpdates, [])
  assert.equal(harness.broadcastCount(), 0)
})

test('switchPanelModel 成功时更新会话、持久化默认模型并广播', () => {
  const harness = freshFlow({ providers: [createProvider({ id: 'p', name: '本地模型' })] })
  const active = createActiveAnnotation({ providerId: 'p', model: 'm' })
  panelSession.setActive(active)

  assert.equal(flow.switchPanelModel('p', 'm2'), true)

  assert.equal(active.providerId, 'p')
  assert.equal(active.model, 'm2')
  assert.deepEqual(harness.settingsUpdates, [{ defaultProviderId: 'p', defaultModel: 'm2' }])
  assert.equal(harness.broadcastCount(), 1)
  assert.deepEqual(harness.payloadsOf('panel:model'), [
    { providerId: 'p', providerName: '本地模型', model: 'm2' }
  ])
})

test('panelReady 有上下文等待时只下发初始化，不开跑', async () => {
  const harness = freshFlow({ providers: [createProvider()] })
  const active = createActiveAnnotation({ started: false, contextPending: true })
  panelSession.setActive(active)
  const init = pendingInit()
  panelSession.setPending(init)

  assert.equal(flow.panelReady(), true)
  assert.equal(active.started, true)
  assert.deepEqual(harness.payloadsOf('panel:init'), [init])
  assert.equal(panelSession.getPending(), null)

  await flushAsync()
  assert.equal(active.runId, 0)
  assert.deepEqual(harness.channels(), ['panel:init'])
})

test('panelReady 没有上下文等待时立即开跑并派发（正面对照）', async () => {
  // 云端 provider + 默认「仅本机」= 校验阶段就停下，不会真的发起网络请求
  const harness = freshFlow({ providers: [createProvider()] })
  const active = createActiveAnnotation({ started: false, contextPending: false })
  panelSession.setActive(active)

  assert.equal(flow.panelReady(), true)
  await flushAsync()

  assert.equal(active.runId, 1)
  assert.deepEqual(harness.channels(), ['panel:reset', 'panel:error'])
  assert.equal(active.pending, false)
  const error = harness.payloadsOf('panel:error')[0] as { message: string }
  assert.ok(error.message.length > 0)
})

test('panelReady 对已经开过的会话返回 false', () => {
  const harness = freshFlow({ providers: [createProvider()] })
  const active = createActiveAnnotation({ started: true })
  panelSession.setActive(active)

  assert.equal(flow.panelReady(), false)
  assert.deepEqual(harness.channels(), [])
})

test('regeneratePanel 在 ask 模式下返回 false 且不动会话', () => {
  const harness = freshFlow()
  const active = createActiveAnnotation({ mode: 'ask', pending: true })
  panelSession.setActive(active)

  assert.equal(flow.regeneratePanel(), false)

  assert.equal(active.pending, true)
  assert.deepEqual(harness.channels(), [])
})

test('regeneratePanel 复位旗标、清空轮次并强制重跑', async () => {
  const harness = freshFlow({ providers: [createProvider()] })
  const run = createAbortSpy()
  const diagnosis = createAbortSpy()
  const active = createActiveAnnotation({
    pending: true,
    diagnosing: true,
    controller: run.controller,
    diagnosisController: diagnosis.controller,
    turns: [createTurn()],
    lastQuestion: '上一问'
  })
  panelSession.setActive(active)

  assert.equal(flow.regeneratePanel(), true)
  // 旧 controller 至少被中止一次。不写死具体次数：regeneratePanel 主动 abort 一次，
  // runAnnotationPipeline 接手时还会对同一个旧 controller 补一次 abort（幂等），
  // 把这个重复次数钉进断言等于测试一个偶然细节，而不是测试行为。
  assert.ok(run.aborted() >= 1, '旧 controller 必须被中止')
  assert.notEqual(active.controller, run.controller, '重跑必须换到新的 controller')
  assert.equal(diagnosis.aborted(), 1)
  assert.equal(active.diagnosing, false)
  assert.equal(active.diagnosisController, null)

  await flushAsync()

  assert.equal(active.runId, 1)
  assert.equal(active.turns.length, 0)
  assert.equal(active.lastQuestion, undefined)
  // forceFresh 只对本次重跑生效，跑完必须归位，否则之后每次都会绕过缓存
  assert.equal(active.forceFresh, false)
  assert.equal(harness.channels().includes('panel:reset'), true)
})

test('鼠标在面板外点下后延迟中止请求并关闭面板', async () => {
  const harness = freshFlow({
    providers: [createProvider()],
    panel: createPanelWindow({ bounds: { x: 100, y: 100, width: 320, height: 400 } })
  })
  const run = createAbortSpy()
  const active = createActiveAnnotation({
    pinned: false,
    focusedOnce: true,
    panelOpenedAt: Date.now() - 5000,
    controller: run.controller
  })
  panelSession.setActive(active)

  flow.handleMouseDown({ x: 900, y: 900 })
  // 关闭是 180ms 的延迟动作（避免全屏/高 DPI 误判），同步时不应该已经关了
  assert.equal(harness.windows.closePanelCalls, 0)

  await new Promise((resolve) => setTimeout(resolve, 260))

  assert.equal(run.aborted(), 1)
  assert.equal(harness.windows.closePanelCalls, 1)
})

test('鼠标在面板内点下后不中止也不关闭', async () => {
  const harness = freshFlow({
    providers: [createProvider()],
    panel: createPanelWindow({ bounds: { x: 100, y: 100, width: 320, height: 400 } })
  })
  const run = createAbortSpy()
  const active = createActiveAnnotation({
    pinned: false,
    focusedOnce: true,
    panelOpenedAt: Date.now() - 5000,
    controller: run.controller
  })
  panelSession.setActive(active)

  flow.handleMouseDown({ x: 180, y: 200 })
  await new Promise((resolve) => setTimeout(resolve, 260))

  assert.equal(run.aborted(), 0)
  assert.equal(harness.windows.closePanelCalls, 0)
})

test('setPanelDepth 在无会话或请求中返回 false，正常时下发深度并广播上下文', () => {
  const harness = freshFlow()
  assert.equal(flow.setPanelDepth('brief'), false)

  const active = createActiveAnnotation({ depth: 'standard' })
  panelSession.setActive(active)
  assert.equal(flow.setPanelDepth('brief'), true)

  assert.equal(active.depth, 'brief')
  assert.deepEqual(harness.payloadsOf('panel:depth'), [{ depth: 'brief' }])
  const context = harness.payloadsOf('panel:context')[0] as Record<string, unknown>
  assert.equal(context.contextChars, (active.context ?? '').length)
})

test('setPanelDomain 切到通用域时关掉编程检查旗标并广播', () => {
  const harness = freshFlow()
  const active = createActiveAnnotation({
    domain: 'programming',
    lightCheck: true,
    fullCheck: true
  })
  panelSession.setActive(active)

  assert.equal(flow.setPanelDomain('general'), true)

  assert.equal(active.domain, 'general')
  assert.equal(active.lightCheck, false)
  assert.equal(active.fullCheck, false)
  assert.deepEqual(harness.settingsUpdates, [{ domainMode: 'general' }])
  assert.equal(harness.broadcastCount(), 1)
  assert.deepEqual(harness.payloadsOf('panel:domain'), [{ domain: 'general' }])
})

test('没有会话时切换收藏返回失败并给出提示', () => {
  const harness = freshFlow()

  const result = flow.togglePanelFavorite()

  assert.equal(result.ok, false)
  assert.equal(result.favorited, false)
  assert.equal(typeof result.error, 'string')
  assert.ok((result.error ?? '').length > 0)
  assert.deepEqual(harness.favoritesCalls, [])
})
