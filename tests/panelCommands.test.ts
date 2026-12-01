import assert from 'node:assert/strict'
import test from 'node:test'
import {
  setPanelDepth,
  setPanelDomain,
  setPanelFullDiagnosis,
  setPanelLightCheck,
  type PanelCommandDeps
} from '../src/main/panelCommands.ts'
import type { ActiveAnnotation } from '../src/main/panelState.ts'
import type { PanelInit, SettingsView } from '../src/shared/types.ts'
import type { SettingsStore } from '../src/main/settings.ts'
import type { WindowManager } from '../src/main/windows.ts'

function active(overrides: Partial<ActiveAnnotation> = {}): ActiveAnnotation {
  return {
    mode: 'ask',
    conversationId: 'c1',
    context: 'ctx',
    contextFull: 'full ctx',
    text: 'text',
    programName: 'app.exe',
    providerId: 'p',
    model: 'm',
    depth: 'standard',
    domain: 'programming',
    runId: 1,
    started: true,
    pending: false,
    diagnosing: false,
    lightCheck: false,
    fullCheck: false,
    pinned: false,
    focusedOnce: true,
    panelOpenedAt: 1,
    contextPending: false,
    turns: [],
    lastQuestion: '上一问',
    controller: null,
    diagnosisController: null,
    ...overrides
  }
}

function deps(
  a: ActiveAnnotation | null,
  settings: Partial<SettingsView> = {},
  pending: PanelInit | null = { mode: 'ask' } as PanelInit
): PanelCommandDeps & {
  events: string[]
  updates: Array<Record<string, unknown>>
  started: number
  rerun: number
  broadcastCount: number
} {
  const events: string[] = []
  const updates: Array<Record<string, unknown>> = []
  const state = {
    fullProjectDiagnosis: false,
    useContext: true,
    contextChars: 300,
    ...settings
  }
  const fakeSettings = {
    get: () => state,
    update: (patch: Record<string, unknown>) => {
      Object.assign(state, patch)
      updates.push(patch)
    }
  } as unknown as SettingsStore
  const fakeWindows = {
    sendPanel: (channel: string, payload?: unknown) => events.push(`${channel}:${JSON.stringify(payload)}`)
  } as unknown as WindowManager
  const counters = { started: 0, rerun: 0, broadcast: 0 }
  const result = {
    getActive: () => a,
    getPending: () => pending,
    settings: fakeSettings,
    windows: fakeWindows,
    broadcast: () => {
      counters.broadcast += 1
    },
    startAnnotation: () => {
      counters.started += 1
    },
    rerunLastAsk: () => {
      counters.rerun += 1
      return true
    },
    events,
    updates,
    get started() {
      return counters.started
    },
    get rerun() {
      return counters.rerun
    },
    get broadcastCount() {
      return counters.broadcast
    }
  }
  return result as PanelCommandDeps & typeof result
}

test('轻量检查开启时关闭全盘诊断并同步待初始化数据', () => {
  const a = active({ lightCheck: false, fullCheck: true })
  const pending = { mode: 'ask' } as PanelInit
  const d = deps(a, {}, pending)
  assert.equal(setPanelLightCheck(d, true), true)
  assert.equal(a.lightCheck, true)
  assert.equal(a.fullCheck, false)
  assert.equal((pending as { lightCheck?: boolean }).lightCheck, true)
  assert.deepEqual(d.updates, [])
  assert.ok(d.events.includes('panel:diagnosis-option:{"enabled":false}'))
  assert.ok(d.events.includes('panel:light-check-option:{"enabled":true}'))
  assert.equal(d.broadcastCount, 0)

  assert.equal(setPanelLightCheck(deps(active({ domain: 'general' }), {}, null), true), false)
})

test('切深度只更新设置和上下文，不重跑当前回答', () => {
  const a = active({ mode: 'ask' })
  const pending = { mode: 'ask' } as PanelInit
  const d = deps(a, {}, pending)
  assert.equal(setPanelDepth(d, 'brief'), true)
  assert.equal(a.depth, 'brief')
  assert.equal(a.context, 'full ctx')
  assert.equal(pending.depth, 'brief')
  assert.equal(d.rerun, 0)
  assert.ok(d.events.some((event) => event.startsWith('panel:depth:')))

  const annotate = active({ mode: 'annotate', lastQuestion: undefined })
  const d2 = deps(annotate)
  assert.equal(setPanelDepth(d2, 'brief'), true)
  assert.equal(d2.started, 0)
  assert.equal(setPanelDepth(d2, ('huge' as unknown) as 'deep'), false)
  assert.equal(setPanelDepth(deps(active({ pending: true })), 'brief'), false)
})

test('注解后追问过，切深度也不重跑、不清空对话', () => {
  const d = deps(active({ mode: 'annotate' }))
  assert.equal(setPanelDepth(d, 'brief'), true)
  assert.equal(d.started, 0)
  assert.equal(d.rerun, 0)
})

test('切到通用领域会关闭一次性检查并清掉全盘诊断设置', () => {
  const a = active({ domain: 'programming', lightCheck: true, fullCheck: true })
  const pending = { mode: 'ask', lightCheck: true, fullProjectDiagnosis: true } as PanelInit
  const d = deps(a, {}, pending)
  assert.equal(setPanelDomain(d, 'general'), true)
  assert.equal(a.domain, 'general')
  assert.equal(a.lightCheck, false)
  assert.equal(a.fullCheck, false)
  assert.equal(pending.lightCheck, false)
  assert.equal(pending.fullProjectDiagnosis, false)
  assert.deepEqual(d.updates, [{ domainMode: 'general' }])
  assert.equal(d.rerun, 0)

  const same = deps(active({ domain: 'programming' }))
  assert.equal(setPanelDomain(same, 'programming'), true)
  assert.deepEqual(same.updates, [])
})

test('全盘诊断只允许编程领域，开启时关闭轻量检查', () => {
  const a = active({ domain: 'programming', lightCheck: true })
  const pending = { mode: 'ask', lightCheck: true } as PanelInit
  const d = deps(a, {}, pending)
  assert.equal(setPanelFullDiagnosis(d, true), true)
  assert.equal(a.lightCheck, false)
  assert.equal(a.fullCheck, true)
  assert.equal(pending.lightCheck, false)
  assert.deepEqual(d.updates, [])
  assert.ok(d.events.includes('panel:diagnosis-option:{"enabled":true}'))

  assert.equal(setPanelFullDiagnosis(deps(active({ domain: 'general' })), true), false)
  assert.equal(setPanelFullDiagnosis(deps(active({ diagnosing: true })), true), false)
})
