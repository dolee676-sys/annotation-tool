import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
type SpawnFunction = typeof import('node:child_process').spawn
import { PassThrough } from 'node:stream'
import { PowershellRuntime } from '../src/main/powershellRuntime.ts'

/**
 * PowerShell 常驻运行时测试。
 * 单测部分注入 fake spawn（进程内 EventEmitter + PassThrough 流），
 * 集成部分真实 spawn powershell.exe（win32 且未设置 ZHUJIE_SKIP_PS_INTEGRATION=1 时执行；
 * 若运行环境拦截真实 spawn，可用该开关只跑单测，单测已覆盖协议/超时/退避/冷却/回退语义）。
 */

interface RecordedCall {
  cmd: string
  args: string[]
  options: unknown
}

interface FakeChild extends EventEmitter {
  stdin: PassThrough
  stdout: PassThrough
  stderr: PassThrough
  pid: number
  killed: boolean
  kill: () => boolean
}

/** 创建一个行为足以模拟 ChildProcess 的假对象。 */
function createFakeChild(pid: number): FakeChild {
  const child = new EventEmitter() as FakeChild
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.pid = pid
  child.killed = false
  child.kill = () => {
    child.killed = true
    queueMicrotask(() => child.emit('close', 1, null))
    return true
  }
  return child
}

const READY_LINE = '{"id":"__ready__","ok":true,"data":"ready"}\n'

interface Harness {
  runtime: PowershellRuntime
  children: FakeChild[]
  spawnCalls: RecordedCall[]
  /** 某子进程 stdin 收到的全部请求行（已解析为对象）。 */
  requestsOf: (index: number) => Array<Record<string, unknown>>
}

function createHarness(
  options: { autoReady?: boolean; runtime?: Record<string, unknown> } = {}
): Harness {
  const children: FakeChild[] = []
  const spawnCalls: RecordedCall[] = []
  const childRequests: Array<Array<Record<string, unknown>>> = []
  let pidCounter = 4242
  const autoReady = options.autoReady !== false
  const spawnFn = ((cmd: string, args: string[], opts: unknown) => {
    spawnCalls.push({ cmd, args, options: opts })
    const child = createFakeChild(pidCounter++)
    // 捕获 stdin 写入的请求行（挂在 spawn 时刻，不会丢 init 请求）。
    const lines: Array<Record<string, unknown>> = []
    childRequests.push(lines)
    let buffer = ''
    child.stdin.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      let newlineIndex = buffer.indexOf('\n')
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex).trim()
        buffer = buffer.slice(newlineIndex + 1)
        if (line.length > 0) lines.push(JSON.parse(line) as Record<string, unknown>)
        newlineIndex = buffer.indexOf('\n')
      }
    })
    child.stdin.on('error', () => {})
    children.push(child)
    if (autoReady) {
      setImmediate(() => child.stdout.write(READY_LINE))
    }
    return child as unknown as ChildProcess
  }) as unknown as SpawnFunction
  const merged = {
    spawnFn,
    ...options.runtime
  } as ConstructorParameters<typeof PowershellRuntime>[0]
  const runtime = new PowershellRuntime({
    ...merged,
    idleExitMs: (options.runtime?.idleExitMs as number) ?? 60_000,
    respawnBaseMs: (options.runtime?.respawnBaseMs as number) ?? 5_000,
    respawnMaxMs: (options.runtime?.respawnMaxMs as number) ?? 8_000,
    cooldownMs: (options.runtime?.cooldownMs as number) ?? 60_000
  })
  return {
    runtime,
    children,
    spawnCalls,
    requestsOf: (index: number) => childRequests[index] ?? []
  }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** 等待直到条件成立（用于异步 close/respawn 时序）。 */
async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时')
    await wait(5)
  }
}

test('常驻运行时：惰性 spawn、init 注入父 PID、协议按 id 匹配', async () => {
  const { runtime, children, spawnCalls, requestsOf } = createHarness()
  try {
    assert.equal(children.length, 0, '首请求前不应 spawn')
    const promise = runtime.request('ping', {}, 5000)
    await wait(20)
    assert.equal(children.length, 1, '首请求立即 spawn 一个子进程')
    const call = spawnCalls[0]
    assert.equal(call.cmd, 'powershell.exe')
    assert.deepEqual(call.args.slice(0, 4), ['-NoProfile', '-NonInteractive', '-STA', '-Command'])
    const initRequest = requestsOf(0)[0] as { id: string; op: string; args: { parentPid: number } }
    assert.equal(initRequest.op, 'init')
    assert.equal(initRequest.args.parentPid, process.pid, 'init 请求携带父进程 PID 心跳目标')
    // 回复乱序两条响应，验证 id 匹配。
    children[0].stdout.write('garbage line\n')
    children[0].stdout.write('{"id":"999","ok":true,"data":"unknown"}\n')
    children[0].stdout.write('{"id":"1","ok":true,"data":"pong"}\n')
    assert.equal(await promise, 'pong')
  } finally {
    runtime.dispose()
  }
})

test('常驻运行时：并发请求各自按 id 配对（响应乱序到达）', async () => {
  const { runtime, children } = createHarness()
  try {
    const first = runtime.request<string>('ping', {}, 5000)
    const second = runtime.request<string>('title', { pointX: -1, pointY: -1 }, 5000)
    await wait(20)
    children[0].stdout.write('{"id":"2","ok":true,"data":"标题"}\n')
    children[0].stdout.write('{"id":"1","ok":true,"data":"pong"}\n')
    assert.equal(await first, 'pong')
    assert.equal(await second, '标题')
  } finally {
    runtime.dispose()
  }
})

test('常驻运行时：op 失败（ok:false）抛错并带错误信息', async () => {
  const { runtime, children } = createHarness()
  try {
    const promise = runtime.request('title', {}, 5000)
    await wait(20)
    children[0].stdout.write('{"id":"1","ok":false,"error":"no-text-pattern-with-selection"}\n')
    await assert.rejects(promise, /no-text-pattern-with-selection/)
  } finally {
    runtime.dispose()
  }
})

test('常驻运行时：请求超时 kill 子进程并触发退避重启', async () => {
  const { runtime, children } = createHarness({
    runtime: { respawnBaseMs: 10, respawnMaxMs: 20 }
  })
  try {
    await assert.rejects(runtime.request('title', {}, 40), /powershell-runtime-request-timeout/)
    await waitFor(() => children[0].killed)
    assert.equal(children[0].killed, true, '超时后必须 kill 子进程')
    await waitFor(() => children.length >= 2)
    assert.ok(children.length >= 2, '退避后应重启出新子进程')
  } finally {
    runtime.dispose()
  }
})

test('常驻运行时：就绪超时拒绝请求并 kill 子进程', async () => {
  const { runtime, children } = createHarness({ autoReady: false })
  try {
    await assert.rejects(runtime.request('ping', {}, 60), /powershell-runtime-not-ready/)
    await waitFor(() => children[0].killed)
    assert.equal(children[0].killed, true)
  } finally {
    runtime.dispose()
  }
})

test('常驻运行时：init 失败（ready 行 ok:false）拒绝等待方并 kill', async () => {
  const { runtime, children } = createHarness({ autoReady: false })
  try {
    const promise = runtime.request('ping', {}, 5000)
    await wait(20)
    children[0].stdout.write('{"id":"__ready__","ok":false,"error":"init-failed"}\n')
    await assert.rejects(promise, /init-failed/)
    await waitFor(() => children[0].killed)
  } finally {
    runtime.dispose()
  }
})

test('常驻运行时：子进程意外退出拒绝未决请求并 fail-fast 重启期间的新请求', async () => {
  const { runtime, children } = createHarness({
    runtime: { respawnBaseMs: 200, respawnMaxMs: 400 }
  })
  try {
    const promise = runtime.request('title', {}, 5000)
    await wait(20)
    children[0].emit('close', 1, null)
    await assert.rejects(promise, /powershell-runtime-child-exited/)
    // respawn 定时器尚未到期：新请求立即抛错（降级旧路径），不排队不重试。
    await assert.rejects(runtime.request('title', {}, 5000), /powershell-runtime-respawning/)
    await waitFor(() => children.length >= 2)
  } finally {
    runtime.dispose()
  }
})

test('常驻运行时：连续重启超过每分钟上限进入冷却，冷却后自动恢复', async () => {
  const { runtime, children, requestsOf } = createHarness({
    runtime: { respawnBaseMs: 5, respawnMaxMs: 10, cooldownMs: 40, maxRestartsPerMinute: 3 }
  })
  try {
    const promise = runtime.request('ping', {}, 5000)
    await wait(20)
    children[0].stdout.write('{"id":"1","ok":true,"data":"pong"}\n')
    await promise
    // 连续 4 次异常退出：前 3 次触发退避重启，第 4 次进入冷却。
    for (let i = 0; i < 3; i++) {
      children[i].emit('close', 1, null)
      await waitFor(() => children.length >= i + 2)
    }
    children[3].emit('close', 1, null)
    await wait(20)
    assert.equal(children.length, 4, '冷却期间不再重启')
    assert.equal(runtime.available, false, '超限后进入冷却')
    await assert.rejects(runtime.request('ping', {}, 1000), /powershell-runtime-cooldown/)
    await wait(60)
    assert.equal(runtime.available, true, '冷却结束自动恢复')
    const after = runtime.request('ping', {}, 5000)
    await wait(20)
    assert.equal(children.length, 5, '冷却结束后惰性重新 spawn')
    const afterId = String(
      (requestsOf(4).find((request) => request.op === 'ping') as { id: string }).id
    )
    children[4].stdout.write(`{"id":"${afterId}","ok":true,"data":"pong"}\n`)
    assert.equal(await after, 'pong')
  } finally {
    runtime.dispose()
  }
})

test('常驻运行时：空闲超时优雅退出且不触发退避，下个请求惰性重启', async () => {
  const { runtime, children } = createHarness({
    runtime: { idleExitMs: 40, respawnBaseMs: 10 }
  })
  try {
    const first = runtime.request('ping', {}, 5000)
    await wait(20)
    children[0].stdout.write('{"id":"1","ok":true,"data":"pong"}\n')
    assert.equal(await first, 'pong')
    await waitFor(() => children[0].killed, 1000)
    // 等 close 事件处理完（child 置空），避免与 idle 定时器竞态。
    await wait(15)
    assert.equal(children.length, 1, '空闲退出不应触发退避重启')
    const second = runtime.request('ping', {}, 5000)
    await waitFor(() => children.length >= 2)
    // 等新子进程的 ready 行被处理、pending 注册完成后再回响应
    // （生产环境无此竞态：运行时先注册 pending 才把请求写进 stdin）。
    await wait(20)
    children[1].stdout.write('{"id":"2","ok":true,"data":"pong"}\n')
    assert.equal(await second, 'pong')
  } finally {
    runtime.dispose()
  }
})

test('常驻运行时：spawn 抛错视为启动失败并计入退避', async () => {
  const spawnCalls: RecordedCall[] = []
  const spawnFn = ((cmd: string, args: string[], opts: unknown) => {
    spawnCalls.push({ cmd, args, options: opts })
    throw new Error('spawn blocked')
  }) as unknown as SpawnFunction
  const runtime = new PowershellRuntime({ spawnFn, respawnBaseMs: 10, respawnMaxMs: 20 })
  try {
    await assert.rejects(runtime.request('ping', {}, 1000), /powershell-runtime-spawn-failed/)
    await wait(30)
    assert.ok(spawnCalls.length >= 2, 'spawn 失败应触发退避重试')
  } finally {
    runtime.dispose()
  }
})

test('常驻运行时：dispose 清理定时器、kill 子进程并移除退出钩子', async () => {
  const { runtime, children } = createHarness()
  const promise = runtime.request('ping', {}, 5000)
  await wait(20)
  const exitListenersBefore = process.listenerCount('exit')
  runtime.dispose()
  assert.equal(children[0].killed, true, 'dispose 必须 kill 子进程')
  assert.equal(process.listenerCount('exit'), exitListenersBefore - 1, 'dispose 移除 exit 钩子')
  await assert.rejects(promise, /powershell-runtime-child-exited|dispose/)
  await assert.rejects(runtime.request('ping', {}, 1000), /powershell-runtime-disposed/)
})

test('常驻运行时：dispose 后再次 dispose 幂等', async () => {
  const { runtime } = createHarness()
  runtime.dispose()
  runtime.dispose()
  assert.ok(true)
})

test('常驻运行时：proctree 返回进程父子表', async () => {
  const { runtime, children, requestsOf } = createHarness()
  try {
    const promise = runtime.queryProcessTree(5000)
    await wait(20)
    const request = requestsOf(0).find((item) => item.op === 'proctree')
    assert.ok(request, '应发出 proctree 请求')
    const payload = [{ ProcessId: 10, ParentProcessId: 1 }, { ProcessId: 11, ParentProcessId: 10 }]
    children[0].stdout.write(`${JSON.stringify({ id: request.id, ok: true, data: payload })}\n`)
    assert.deepEqual(await promise, payload)
  } finally {
    runtime.dispose()
  }
})

test('常驻运行时：proctree 返回非数组时降级为空数组', async () => {
  const { runtime, children, requestsOf } = createHarness()
  try {
    const promise = runtime.queryProcessTree(5000)
    await wait(20)
    const request = requestsOf(0).find((item) => item.op === 'proctree')
    assert.ok(request, '应发出 proctree 请求')
    children[0].stdout.write(`${JSON.stringify({ id: request.id, ok: true, data: null })}\n`)
    assert.deepEqual(await promise, [])
  } finally {
    runtime.dispose()
  }
})

// ── 集成测试：真实 spawn powershell.exe（win32 专用） ─────────────────────
const integrationSkip =
  process.platform !== 'win32' || process.env.ZHUJIE_SKIP_PS_INTEGRATION === '1'
const skipMessage = integrationSkip ? '非 win32 或 ZHUJIE_SKIP_PS_INTEGRATION=1' : false

test('集成：常驻子进程 ping 往返（首次含 spawn+Add-Type 编译）', { skip: skipMessage }, async () => {
  const runtime = new PowershellRuntime()
  try {
    const firstData = await runtime.request<string>('ping', {}, 15000)
    assert.equal(firstData, 'pong')
    const t0 = Date.now()
    const hotData = await runtime.request<string>('ping', {}, 6000)
    const hotMs = Date.now() - t0
    assert.equal(hotData, 'pong')
    assert.ok(hotMs < 1000, `热态 ping 应远小于 1s，实测 ${hotMs}ms`)
  } finally {
    runtime.dispose()
  }
})

test('集成：title 操作返回字符串', { skip: skipMessage }, async () => {
  const runtime = new PowershellRuntime()
  try {
    await runtime.request('ping', {}, 15000)
    const title = await runtime.request<string>('title', { pointX: -1, pointY: -1 }, 6000)
    assert.equal(typeof title, 'string')
  } finally {
    runtime.dispose()
  }
})

test('集成：selection 空选区返回与旧实现一致的失败格式', { skip: skipMessage }, async () => {
  const runtime = new PowershellRuntime()
  try {
    await runtime.request('ping', {}, 15000)
    const data = await runtime.request<Record<string, unknown>>(
      'selection',
      { pointX: -1, pointY: -1, before: 300, after: 300, selectedB64: '' },
      15000
    )
    assert.equal(typeof data, 'object')
    assert.equal(data.ok, false)
    assert.equal(data.error, 'no-text-pattern-with-selection')
    assert.equal(typeof data.windowTitle, 'string')
  } finally {
    runtime.dispose()
  }
})
