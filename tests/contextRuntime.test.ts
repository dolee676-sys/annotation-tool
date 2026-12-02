import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getForegroundWindowTitle,
  getSelectionContext,
  __setRuntimeCallerForTests,
  type RuntimeCaller
} from '../src/main/context.ts'

/**
 * context.ts 两函数在「helper 成功 / helper 失败」两分支下的行为契约测试。
 * 成功分支注入 fake caller（不 spawn）；
 * 失败分支真实走旧的一次性 execFile 路径（win32，若环境拦截 spawn 也会以
 * {ok:false} / '' 形态返回，断言依然成立）。
 */

/** 回退旧路径的测试需要真实 spawn powershell.exe；非 win32 或显式关闭时跳过。 */
const legacySkip =
  process.platform !== 'win32' || process.env.ZHUJIE_SKIP_PS_INTEGRATION === '1'
const legacySkipMessage = legacySkip ? '非 win32 或 ZHUJIE_SKIP_PS_INTEGRATION=1' : false

test('getForegroundWindowTitle：helper 成功时返回 trim 后的标题', async () => {
  const caller: RuntimeCaller = async (op, args) => {
    assert.equal(op, 'title')
    assert.deepEqual(args, { pointX: -1, pointY: -1 })
    return '  某个窗口标题  '
  }
  const restore = __setRuntimeCallerForTests(caller)
  try {
    const title = await getForegroundWindowTitle()
    assert.equal(title, '某个窗口标题')
  } finally {
    restore()
  }
})

test('getForegroundWindowTitle：坐标参数正确传递给 helper', async () => {
  const seen: Array<Record<string, unknown>> = []
  const caller: RuntimeCaller = async (_op, args) => {
    seen.push(args)
    return '标题'
  }
  const restore = __setRuntimeCallerForTests(caller)
  try {
    await getForegroundWindowTitle({ x: 12.6, y: 98.2 })
    assert.deepEqual(seen[0], { pointX: 13, pointY: 98 })
  } finally {
    restore()
  }
})

test('getSelectionContext：helper 成功时做与旧实现一致的截断与清理', async () => {
  // before=300 → 上限 = 300*2+1200 = 1800。返回文本以两个空格开头：
  // slice(0,1800) = 2 空格 + 1798 个「甲」，trim 后剩 1798 个「甲」。
  const longText = '甲'.repeat(1900)
  const caller: RuntimeCaller = async (op, args) => {
    assert.equal(op, 'selection')
    assert.equal((args as { before: number }).before, 300)
    assert.equal((args as { after: number }).after, 300)
    assert.equal(typeof (args as { selectedB64: string }).selectedB64, 'string')
    return {
      ok: true,
      text: `  ${longText}  `,
      selected: '选中的话',
      method: 'selection',
      windowTitle: '标题'
    }
  }
  const restore = __setRuntimeCallerForTests(caller)
  try {
    const result = await getSelectionContext(300, '选中的话')
    assert.equal(result.ok, true)
    assert.equal(result.text?.length, 1798)
    assert.equal(result.text, result.text?.trim())
    assert.equal(result.selected, '选中的话')
    assert.equal(result.method, 'selection')
    assert.equal(result.windowTitle, '标题')
  } finally {
    restore()
  }
})

test('getSelectionContext：helper 返回 ok:false 时原样透传（no-text-pattern-with-selection 约定不变）', async () => {
  const caller: RuntimeCaller = async () => ({
    ok: false,
    error: 'no-text-pattern-with-selection',
    windowTitle: '文档 - 编辑器'
  })
  const restore = __setRuntimeCallerForTests(caller)
  try {
    const result = await getSelectionContext(300, '某段文字')
    assert.deepEqual(result, {
      ok: false,
      error: 'no-text-pattern-with-selection',
      windowTitle: '文档 - 编辑器'
    })
  } finally {
    restore()
  }
})

test('getSelectionContext：helper 返回非对象时回退真实旧路径（不 spawn helper）', { skip: legacySkipMessage }, async () => {
  let calls = 0
  const caller: RuntimeCaller = async () => {
    calls += 1
    return 'not-an-object' as unknown as object
  }
  const restore = __setRuntimeCallerForTests(caller)
  try {
    // 回退走的是真实旧路径（不是 caller）。旧路径结果取决于测试机上聚焦的应用，
    // 可能成功也可能失败，因此只断言结果形态与旧实现的 JSON 约定一致。
    const result = await getSelectionContext(300, 'x')
    assert.equal(calls, 1, '回退后不再经过 caller')
    assert.equal(typeof result.ok, 'boolean')
    if (result.ok) {
      assert.equal(typeof result.text, 'string')
    } else {
      assert.equal(typeof result.error, 'string')
    }
  } finally {
    restore()
  }
})

test('getForegroundWindowTitle：helper 抛错时回退旧路径（真实 powershell），仍返回字符串', { skip: legacySkipMessage }, async () => {
  const caller: RuntimeCaller = async () => {
    throw new Error('powershell-runtime-cooldown')
  }
  const restore = __setRuntimeCallerForTests(caller)
  try {
    const title = await getForegroundWindowTitle()
    assert.equal(typeof title, 'string')
  } finally {
    restore()
  }
})

test('getSelectionContext：helper 抛错时回退旧路径（真实 powershell），失败格式与旧实现一致', { skip: legacySkipMessage }, async () => {
  const caller: RuntimeCaller = async () => {
    throw new Error('powershell-runtime-respawning')
  }
  const restore = __setRuntimeCallerForTests(caller)
  try {
    // 空选区：旧脚本 throw no-text-pattern-with-selection → {ok:false, error:...}
    const result = await getSelectionContext(300, '')
    assert.equal(typeof result.ok, 'boolean')
    if (!result.ok) {
      assert.equal(typeof result.error, 'string')
    } else {
      assert.equal(typeof result.text, 'string')
    }
  } finally {
    restore()
  }
})

test('getSelectionContext：传给 helper 的 selectedB64 与 selectedText 对应（ASCII 安全）', async () => {
  const caller: RuntimeCaller = async (_op, args) => {
    const { selectedB64 } = args as { selectedB64: string }
    const decoded = Buffer.from(selectedB64, 'base64').toString('utf8')
    assert.equal(decoded, '选中的中文')
    return { ok: false, error: 'no-text-pattern-with-selection' }
  }
  const restore = __setRuntimeCallerForTests(caller)
  try {
    const result = await getSelectionContext(300, '选中的中文')
    assert.equal(result.ok, false)
  } finally {
    restore()
  }
})
