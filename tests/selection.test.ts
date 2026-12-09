import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SelectionService,
  type HookStatus,
  type SelectionHookInstance
} from '../src/main/selectionCore.ts'

interface FakeHook extends SelectionHookInstance {
  handlers: Map<string, (payload: never) => void>
  startResult: boolean
  startError?: string
  starts: number
  stopped: boolean
}

function createFakeHook(): FakeHook {
  const fake: FakeHook = {
    handlers: new Map(),
    startResult: true,
    starts: 0,
    stopped: false,
    on(event: string, cb: (payload: never) => void) {
      fake.handlers.set(event, cb)
    },
    start() {
      fake.starts += 1
      if (fake.startError) {
        fake.handlers.get('error')?.(new Error(fake.startError) as never)
      }
      return fake.startResult
    },
    stop() {
      fake.stopped = true
      fake.handlers.get('status')?.('stopped' as never)
    },
    cleanup() {},
    getCurrentSelection() {
      return null
    }
  }
  return fake
}

function createService(hook: FakeHook) {
  const statuses: Array<{ status: HookStatus; error?: string }> = []
  const service = new SelectionService(
    {
      onSelection: () => undefined,
      onMouseDown: () => undefined,
      onWheel: () => undefined,
      onEscape: () => undefined,
      onStatus: (status, error) => statuses.push({ status, error })
    },
    () => hook
  )
  return { service, statuses }
}

test('取词服务启动失败时保留错误、允许重试', () => {
  const hook = createFakeHook()
  hook.startResult = false
  const { service, statuses } = createService(hook)

  assert.equal(service.start(), false)
  assert.equal(service.status, 'error')
  assert.equal(service.isRunning(), false)
  assert.match(service.error ?? '', /启动失败/)
  assert.equal(hook.stopped, true)
  assert.deepEqual(statuses.at(-1)?.status, 'error')

  hook.startResult = true
  assert.equal(service.restart(), true)
  assert.equal(service.status, 'running')
  assert.equal(service.error, undefined)
  assert.equal(service.isRunning(), true)
})

test('启动阶段收到 error 事件不会被 running 覆盖', () => {
  const hook = createFakeHook()
  hook.startError = '访问被安全软件拦截'
  const { service } = createService(hook)

  assert.equal(service.start(), false)
  assert.equal(service.status, 'error')
  assert.equal(service.error, '访问被安全软件拦截')
  assert.equal(service.isRunning(), false)

  hook.startError = undefined
  assert.equal(service.restart(), true)
  assert.equal(service.status, 'running')
})

test('停止取词服务后状态与运行判断一致', () => {
  const hook = createFakeHook()
  const { service } = createService(hook)
  assert.equal(service.start(), true)
  service.stop()
  assert.equal(service.status, 'stopped')
  assert.equal(service.isRunning(), false)
  assert.equal(hook.stopped, true)
})

test('单次拖动读不到选区不重启，连续三次才静默重启', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const hook = createFakeHook()
  const { service } = createService(hook)
  service.start()

  const drag = (): void => {
    hook.handlers.get('mouse-down')?.({ x: 100, y: 100, button: 0 } as never)
    hook.handlers.get('mouse-up')?.({ x: 180, y: 100, button: 0 } as never)
  }

  drag()
  t.mock.timers.tick(4999)
  assert.equal(hook.starts, 1)
  t.mock.timers.tick(1)
  assert.equal(hook.starts, 1, '拖窗口/滚动条这类单次无选区拖动不应重启')

  drag()
  t.mock.timers.tick(5000)
  assert.equal(hook.starts, 1)

  drag()
  t.mock.timers.tick(5000)
  assert.equal(hook.starts, 2)
  assert.equal(service.status, 'running')
})

test('超时后底层仍能读到选区时补发结果且不重启', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const hook = createFakeHook()
  const got: string[] = []
  const service = new SelectionService(
    {
      onSelection: (data) => got.push(data.text),
      onMouseDown: () => undefined,
      onWheel: () => undefined,
      onEscape: () => undefined,
      onStatus: () => undefined
    },
    () => hook
  )
  service.start()
  hook.getCurrentSelection = () => ({ text: '救回来的选区' })

  hook.handlers.get('mouse-down')?.({ x: 100, y: 100, button: 0 } as never)
  hook.handlers.get('mouse-up')?.({ x: 180, y: 100, button: 0 } as never)
  t.mock.timers.tick(5000)

  assert.equal(hook.starts, 1)
  assert.deepEqual(got, ['救回来的选区'])
})

test('正常选区会清零连续未命中计数', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const hook = createFakeHook()
  const { service } = createService(hook)
  service.start()

  const drag = (): void => {
    hook.handlers.get('mouse-down')?.({ x: 100, y: 100, button: 0 } as never)
    hook.handlers.get('mouse-up')?.({ x: 180, y: 100, button: 0 } as never)
  }

  drag()
  t.mock.timers.tick(5000)
  drag()
  t.mock.timers.tick(5000)
  drag()
  hook.handlers.get('text-selection')?.({ text: '正常选区' } as never)

  drag()
  t.mock.timers.tick(5000)
  drag()
  t.mock.timers.tick(5000)

  assert.equal(hook.starts, 1)
})

test('正常选区会取消超时恢复，单击不会误重启', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const hook = createFakeHook()
  const { service } = createService(hook)
  service.start()

  hook.handlers.get('mouse-down')?.({ x: 100, y: 100, button: 0 } as never)
  hook.handlers.get('mouse-up')?.({ x: 100, y: 100, button: 0 } as never)
  t.mock.timers.tick(10000)
  assert.equal(hook.starts, 1)

  hook.handlers.get('mouse-down')?.({ x: 100, y: 100, button: 0 } as never)
  hook.handlers.get('mouse-up')?.({ x: 180, y: 100, button: 0 } as never)
  t.mock.timers.tick(1000)
  hook.handlers.get('text-selection')?.({ text: '选中文字' } as never)
  t.mock.timers.tick(10000)
  assert.equal(hook.starts, 1)
})

test('运行中报错会自动恢复，启动失败不会被定时器反复重启', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const hook = createFakeHook()
  const { service } = createService(hook)
  service.start()
  hook.handlers.get('error')?.(new Error('运行时异常') as never)
  assert.equal(service.status, 'error')
  t.mock.timers.tick(3000)
  assert.equal(hook.starts, 2)
  assert.equal(service.status, 'running')

  hook.startResult = false
  service.stop()
  assert.equal(service.start(), false)
  t.mock.timers.tick(20000)
  assert.equal(hook.starts, 3)
})
