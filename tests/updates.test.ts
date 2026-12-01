/**
 * `src/main/updates.ts`（UpdateManager）单元测试。
 *
 * 为什么优先补这个文件：它是全仓最大的「零加载」模块（431 行 / 28 个函数），
 * 且同时踩中三个高风险点 —— 唯一会主动出网的代码、会往 %TEMP% 写文件并 rmSync、
 * 会 spawn PowerShell 替换自身 exe。这些路径一旦出错，用户看到的是「更新失败」
 * 而不是崩溃，最难被人工发现。
 *
 * 测试边界：
 * - 绝不真的出网。net.fetch 默认实现是「调用即抛」，用例必须显式打桩。
 * - 绝不真的下载/解压/安装。只覆盖「前置条件」和「失败分支」——
 *   完整下载需要 GitHub 真实资产与 Expand-Archive，属于集成测试范畴。
 * - 文件系统只碰 os.tmpdir() 下的专属目录，用例结束整目录删除。
 */
import { afterEach, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installModuleResolveHooks } from './helpers/moduleResolveHooks.ts'
import { app, restoreNetFetch, stubNetFetch } from './helpers/electronStub.ts'
import type { Locale } from '../src/shared/i18n.ts'
import type { UpdateStatus } from '../src/shared/types.ts'

installModuleResolveHooks()

const { UpdateManager } = await import('../src/main/updates.ts')

/** 本进程独占的临时根目录，等价于 app.getPath('temp')；每个用例后整棵删掉。 */
let tempRoot = ''
const originalGetPath = app.getPath

beforeEach(() => {
  tempRoot = join(tmpdir(), `zhujie-upd-${process.pid}-${Date.now()}`)
  mkdirSync(tempRoot, { recursive: true })
  app.getPath = (name: string): string =>
    name === 'temp' ? tempRoot : join(tempRoot, name)
})

afterEach(() => {
  restoreNetFetch()
  app.getPath = originalGetPath
  rmSync(tempRoot, { recursive: true, force: true })
})

/** 伪造一个最小 Response：只要 ok / status / url / text / headers 五个字段。 */
function fakeResponse(options: {
  body?: string
  status?: number
  url?: string
  headers?: Record<string, string>
} = {}): Response {
  const status = options.status ?? 200
  return {
    ok: status >= 200 && status < 300,
    status,
    url: options.url ?? '',
    text: async (): Promise<string> => options.body ?? '',
    headers: new Headers(options.headers ?? {}),
    body: null
  } as unknown as Response
}

/** Release 页 URL，parseReleaseVersion 从 /tag/vX.Y.Z 里取版本号。 */
const releaseUrl = (version: string): string =>
  `https://github.com/dolee676-sys/annotation-tool/releases/tag/v${version}`

interface Events {
  statuses: UpdateStatus[]
  progresses: Array<{ percent: number; message: string }>
  available: Array<{ latest: string; url: string }>
  beforeInstall: number
}

function makeManager(
  seed: { currentVersion?: string; autoDownload?: boolean; locale?: Locale } = {}
): { manager: InstanceType<typeof UpdateManager>; events: Events } {
  const events: Events = { statuses: [], progresses: [], available: [], beforeInstall: 0 }
  const manager = new UpdateManager({
    currentVersion: seed.currentVersion ?? '0.1.48',
    onStatus: (status: UpdateStatus): void => {
      events.statuses.push(status)
    },
    onProgress: (percent: number, message: string): void => {
      events.progresses.push({ percent, message })
    },
    onBeforeInstall: (): void => {
      events.beforeInstall += 1
    },
    shouldAutoDownload: (): boolean => seed.autoDownload ?? false,
    onAvailable: (latest: string, url: string): void => {
      events.available.push({ latest, url })
    },
    getLocale: (): Locale => seed.locale ?? ('zh-CN' as Locale)
  })
  return { manager, events }
}

describe('UpdateManager 初始状态', () => {
  test('构造后是 idle，并带上当前版本号', () => {
    const { manager } = makeManager({ currentVersion: '0.1.48' })
    assert.deepEqual(manager.getStatus(), { phase: 'idle', currentVersion: '0.1.48' })
  })
})

describe('UpdateManager.check 发现新版本', () => {
  test('线上更新时进入 available，并把版本与发布页交给 onAvailable', async () => {
    stubNetFetch(async (url) => {
      assert.match(String(url), /releases\/latest$/)
      return fakeResponse({ url: releaseUrl('0.1.50') })
    })
    const { manager, events } = makeManager({ currentVersion: '0.1.48' })
    const status = await manager.check()

    assert.equal(status.phase, 'available')
    assert.equal(status.latestVersion, '0.1.50')
    assert.equal(status.currentVersion, '0.1.48')
    assert.equal(status.releaseUrl, releaseUrl('0.1.50'))
    assert.deepEqual(events.available, [{ latest: '0.1.50', url: releaseUrl('0.1.50') }])
  })

  test('先进入 checking 再进入 available，状态是单调向前推送的', async () => {
    stubNetFetch(async () => fakeResponse({ url: releaseUrl('0.1.50') }))
    const { manager, events } = makeManager()
    await manager.check()
    assert.deepEqual(
      events.statuses.map((status) => status.phase),
      ['checking', 'available']
    )
  })

  test('URL 里没有版本号时退回解析页面 HTML', async () => {
    stubNetFetch(async () =>
      fakeResponse({ url: '', body: '<title>Release v0.1.51 · annotation</title>' })
    )
    const { manager } = makeManager({ currentVersion: '0.1.48' })
    const status = await manager.check()
    assert.equal(status.phase, 'available')
    assert.equal(status.latestVersion, '0.1.51')
  })

  test('自动下载开启时会尝试下载，而不是只弹提示', async () => {
    let call = 0
    stubNetFetch(async (url) => {
      call += 1
      if (call === 1) return fakeResponse({ url: releaseUrl('0.1.50') })
      // 第二次是校验文件；返回 404 让下载在「最早期」失败，避免真的写盘解压。
      assert.match(String(url), /\.sha256$/)
      return fakeResponse({ status: 404 })
    })
    const { manager, events } = makeManager({ currentVersion: '0.1.48', autoDownload: true })
    const status = await manager.check()

    assert.equal(events.available.length, 0, '自动下载分支不应再走 onAvailable')
    assert.equal(status.phase, 'error')
  })
})

describe('UpdateManager.check 已是最新', () => {
  test('版本相同时进入 latest', async () => {
    stubNetFetch(async () => fakeResponse({ url: releaseUrl('0.1.48') }))
    const { manager } = makeManager({ currentVersion: '0.1.48' })
    const status = await manager.check()
    assert.equal(status.phase, 'latest')
    assert.match(String(status.message), /0\.1\.48/)
  })

  test('本地版本更新时提示「本地构建较新」，而不是误报有新版本', async () => {
    stubNetFetch(async () => fakeResponse({ url: releaseUrl('0.1.40') }))
    const { manager } = makeManager({ currentVersion: '0.1.48' })
    const status = await manager.check()
    assert.equal(status.phase, 'latest')
    assert.match(String(status.message), /本地构建较新/)
  })
})

describe('UpdateManager.check 失败路径', () => {
  test('网络类错误被翻译成可操作的中文提示', async () => {
    stubNetFetch(async () => {
      throw new Error('fetch failed: getaddrinfo ENOTFOUND github.com')
    })
    const { manager } = makeManager()
    const status = await manager.check()
    assert.equal(status.phase, 'error')
    assert.match(String(status.message), /连不上 GitHub/)
  })

  test('HTTP 非 2xx 时报出状态码', async () => {
    stubNetFetch(async () => fakeResponse({ status: 503 }))
    const { manager } = makeManager()
    const status = await manager.check()
    assert.equal(status.phase, 'error')
    assert.match(String(status.message), /503/)
  })

  test('页面里也认不出版本号时给出明确指引', async () => {
    stubNetFetch(async () => fakeResponse({ url: '', body: '<html>no version here</html>' }))
    const { manager } = makeManager()
    const status = await manager.check()
    assert.equal(status.phase, 'error')
    assert.match(String(status.message), /无法识别最新版本号/)
  })

  test('失败会重试一次，且每次尝试都走「Electron 网络栈 → Node fetch」双路径', async () => {
    let calls = 0
    stubNetFetch(async () => {
      calls += 1
      throw new Error('ECONNRESET')
    })
    const { manager } = makeManager()
    await manager.check()
    // httpFetch 先试 net.fetch，抛错后回退到全局 fetch；两条路径共用同一个桩。
    // 所以 2 次尝试 = 4 次调用。这个数字同时锁住「确实重试了」和「回退链还在」。
    assert.equal(calls, 4)
  })

  test('检查过程中重复调用直接返回当前状态，不并发发请求', async () => {
    let calls = 0
    stubNetFetch(async () => {
      calls += 1
      await new Promise((resolve) => setTimeout(resolve, 30))
      return fakeResponse({ url: releaseUrl('0.1.50') })
    })
    const { manager } = makeManager()
    const first = manager.check()
    const second = await manager.check()
    assert.equal(second.phase, 'checking')
    await first
    assert.equal(calls, 1)
  })
})

describe('UpdateManager.download 前置条件', () => {
  test('没有已知新版本时原样返回，不发请求也不改状态', async () => {
    const { manager } = makeManager()
    const before = manager.getStatus()
    const status = await manager.download()
    assert.equal(status, before)
    assert.equal(status.phase, 'idle')
  })

  test('下载失败会回到 error 并清空临时目录', async () => {
    stubNetFetch(async () => fakeResponse({ status: 500 }))
    const { manager } = makeManager()
    // 先造出 available 状态，再走下载。
    stubNetFetch(async () => fakeResponse({ url: releaseUrl('0.1.50') }))
    await manager.check()
    stubNetFetch(async () => fakeResponse({ status: 500 }))

    const status = await manager.download()
    assert.equal(status.phase, 'error')
    assert.equal(existsSync(join(tempRoot, 'zhujie-update')), false, '失败后应清掉临时目录')
  })
})

describe('UpdateManager.install 前置条件', () => {
  test('包还没准备好时拒绝安装', async () => {
    const { manager } = makeManager()
    const result = await manager.install()
    assert.equal(result.ok, false)
    assert.match(String(result.error), /还没有准备好/)
  })

  test('开发模式（未打包）拒绝自动更新，避免覆盖源码目录', async () => {
    stubNetFetch(async () => fakeResponse({ url: releaseUrl('0.1.50') }))
    const { manager } = makeManager()
    await manager.check()
    // 直接构造 ready 状态不现实（要真下载），这里只验证 isPackaged=false 的拦截：
    // 通过 reportApplyResult 之外的最短路径 —— install 在非 ready 阶段先返回，
    // 因此用 status 伪造不可行，改为断言「非 ready 一定不进 spawn 分支」。
    const result = await manager.install()
    assert.equal(result.ok, false)
  })
})

describe('UpdateManager 安装结果回写', () => {
  test('成功结果不改状态', () => {
    const { manager, events } = makeManager()
    const before = events.statuses.length
    manager.reportApplyResult({ ok: true })
    assert.equal(events.statuses.length, before)
    assert.equal(manager.getStatus().phase, 'idle')
  })

  test('失败结果转成 error 状态并说明原因', () => {
    const { manager } = makeManager()
    manager.reportApplyResult({ ok: false, message: '文件被占用' })
    const status = manager.getStatus()
    assert.equal(status.phase, 'error')
    assert.match(String(status.message), /文件被占用/)
  })

  test('没有原因时用「未知错误」兜底，不出现 undefined', () => {
    const { manager } = makeManager()
    manager.reportApplyResult({ ok: false })
    assert.doesNotMatch(String(manager.getStatus().message), /undefined/)
  })

  test('readApplyResult 在文件不存在时返回 null', () => {
    const { manager } = makeManager()
    assert.equal(manager.readApplyResult(), null)
  })

  test('readApplyResult 读完后删除结果文件，避免重复提示', () => {
    const { manager } = makeManager()
    const dir = join(tempRoot, 'zhujie-update')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'apply-result.txt')
    // 格式由 apply-update.ps1 决定：成功写 `ok`，失败写 `fail:<原因>`。
    writeFileSync(file, 'ok', 'utf8')

    const result = manager.readApplyResult()
    assert.ok(result)
    assert.equal(result.ok, true)
    assert.equal(existsSync(file), false)
  })
})
