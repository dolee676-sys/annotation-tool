/**
 * `src/main/appBootstrapIpc.ts`（IPC 信任包装）单元测试。
 *
 * 迁移自 appBootstrap.ts 前先确认 tests/appBootstrap.test.ts 的
 * 「IPC handle · 来源校验」已覆盖行为（来源白名单、缺 senderFrame 拒绝、
 * 转发返回值），那份测试现在继续作为装配层的回归契约；本文件针对
 * 信任包装本身补装配层测不到的细节：dev URL 透传、转发参数、多通道注册。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { assertTrustedSender, createTrustedHandle } from '../src/main/appBootstrapIpc.ts'

/** 造一组假依赖：rendererFileUrl 把路径转成 file:// URL，白名单按调用方可配。 */
function makeGuard(options: { trustedUrls?: string[] } = {}) {
  const handled: Array<{ channel: string; listener: unknown }> = []
  const deps = {
    ipcMain: {
      handle: (channel: string, listener: unknown) => handled.push({ channel, listener })
    },
    rendererFileUrl: (indexPath: string) => `file:///${indexPath.replace(/\\/g, '/')}`,
    isTrustedRendererUrl: (url: string, appFileUrl: string, devUrl?: string) => {
      if (url === appFileUrl) return true
      return Boolean(devUrl) && (options.trustedUrls ?? []).includes(url)
    }
  }
  return { deps, handled }
}

const ENV: Record<string, string | undefined> = {}
const EXEC_DIR = 'C:\\app\\out\\main'
/** 与生产代码里拼出来的可信 URL 一致（join 会把 `..` 归一化掉）。 */
const TRUSTED_URL = `file:///C:/app/out/renderer/index.html`

describe('assertTrustedSender · 来源校验', () => {
  test('可信来源不抛错', () => {
    const { deps } = makeGuard()
    assert.doesNotThrow(() =>
      assertTrustedSender(deps, ENV, EXEC_DIR, { senderFrame: { url: TRUSTED_URL } })
    )
  })

  test('不可信来源抛错，错误信息可读', () => {
    const { deps } = makeGuard()
    assert.throws(
      () => assertTrustedSender(deps, ENV, EXEC_DIR, { senderFrame: { url: 'https://evil' } }),
      /拒绝来自不可信页面的请求/
    )
  })

  test('没有 senderFrame 按不可信处理（空 URL 不在白名单里）', () => {
    const { deps } = makeGuard()
    assert.throws(() => assertTrustedSender(deps, ENV, EXEC_DIR, {}), /拒绝来自不可信页面/)
  })

  test('dev URL 只在 env 给了 ELECTRON_RENDERER_URL 时才参与白名单', () => {
    const { deps } = makeGuard({ trustedUrls: ['http://localhost:5173'] })
    const devEvent = { senderFrame: { url: 'http://localhost:5173' } }
    assert.doesNotThrow(() =>
      assertTrustedSender(deps, { ELECTRON_RENDERER_URL: 'http://localhost:5173' }, EXEC_DIR, devEvent)
    )
    assert.throws(() => assertTrustedSender(deps, ENV, EXEC_DIR, devEvent), /拒绝来自不可信页面/)
  })
})

describe('createTrustedHandle · 注册包装', () => {
  test('每个通道都注册到 ipcMain，且监听器是包装后的', () => {
    const { deps, handled } = makeGuard()
    const handle = createTrustedHandle(deps, ENV, EXEC_DIR)
    handle('demo:a', () => 'a')
    handle('demo:b', () => 'b')
    assert.deepEqual(
      handled.map((item) => item.channel),
      ['demo:a', 'demo:b']
    )
  })

  test('可信请求转发给业务监听器，参数与返回值都透传', () => {
    const { deps, handled } = makeGuard()
    const handle = createTrustedHandle(deps, ENV, EXEC_DIR)
    const seen: unknown[] = []
    handle('demo:echo', (_event, ...args) => {
      seen.push(...args)
      return 'ok'
    })
    const listener = handled[0].listener as (event: unknown, ...args: unknown[]) => unknown
    const result = listener({ senderFrame: { url: TRUSTED_URL } }, 'x', 2)
    assert.equal(result, 'ok')
    assert.deepEqual(seen, ['x', 2])
  })

  test('不可信请求在包装层抛错，业务监听器不会被调用', () => {
    const { deps, handled } = makeGuard()
    const handle = createTrustedHandle(deps, ENV, EXEC_DIR)
    let called = false
    handle('demo:guard', () => {
      called = true
      return 'ok'
    })
    const listener = handled[0].listener as (event: unknown, ...args: unknown[]) => unknown
    assert.throws(() => listener({ senderFrame: { url: 'https://evil' } }), /拒绝来自不可信页面/)
    assert.equal(called, false)
  })
})
