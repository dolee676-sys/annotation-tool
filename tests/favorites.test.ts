/**
 * `src/main/favorites.ts`（FavoriteStore）单元测试。
 *
 * 这个 store 之前没有独立测试文件：收藏的读取/写入失败有别的用例覆盖，
 * 但 add / setTitle / remove / clear / findByTurnId 这几个公开方法一直是 0 覆盖。
 * 它们全都有「写盘失败就回滚内存」的逻辑（`if (this.rewrite()) return true; this.items = previous`），
 * 这条回滚没人验证过 —— 一旦回滚写错，用户会看到「收藏显示成功，重启后没了」。
 *
 * 这里只测内存与落盘的一致性，不注入磁盘故障（那部分由 writeFailures 用例覆盖）。
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FavoriteStore } from '../src/main/favorites.ts'
import type { FavoriteRecord } from '../src/shared/types.ts'

let dir = ''

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'zhujie-favorites-'))
})

after(() => {
  // Windows 上句柄释放有延迟，带退避重试；sync 实现因为在 after 里
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt === 9) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
})

/** 造一条最小可用的收藏记录，字段只填必需的。 */
function record(overrides: Partial<FavoriteRecord> = {}): FavoriteRecord {
  return {
    id: 'fav-1',
    turnId: 'turn-1',
    ts: 1_700_000_000_000,
    mode: 'general' as never,
    programName: '',
    providerName: '本地模型',
    model: 'qwen2',
    text: '被注解的原文',
    answer: '注解回答',
    totalTokens: 0,
    cost: 0,
    ...overrides
  }
}

/** 每个用例用独立子目录，避免互相污染。 */
function freshStore(): FavoriteStore {
  return new FavoriteStore(mkdtempSync(join(dir, 'case-')))
}

describe('FavoriteStore.newId', () => {
  test('每次返回不同的非空 id', () => {
    const store = freshStore()
    const a = store.newId()
    const b = store.newId()
    assert.ok(a.length > 0)
    assert.notEqual(a, b)
  })
})

describe('FavoriteStore.add 与 list', () => {
  test('新增后能读到，且列表是倒序（最新的在前）', () => {
    const store = freshStore()
    assert.equal(store.add(record({ id: 'a', turnId: 'ta', title: '第一条' })), true)
    assert.equal(store.add(record({ id: 'b', turnId: 'tb', title: '第二条' })), true)

    const list = store.list()
    assert.equal(list.length, 2)
    assert.equal(list[0].id, 'b', '最新的应该排在最前')
    assert.equal(list[1].id, 'a')
  })

  test('落盘后再读回来内容一致（不是只存在内存里）', () => {
    const caseDir = mkdtempSync(join(dir, 'persist-'))
    const first = new FavoriteStore(caseDir)
    first.add(record({ id: 'keep', turnId: 'tk', title: '要留住的' }))

    const reopened = new FavoriteStore(caseDir)
    const list = reopened.list()
    assert.equal(list.length, 1)
    assert.equal(list[0].title, '要留住的')
  })
})

describe('FavoriteStore.findByTurnId', () => {
  test('命中时返回对应记录', () => {
    const store = freshStore()
    store.add(record({ id: 'x', turnId: 'target' }))
    assert.equal(store.findByTurnId('target')?.id, 'x')
  })

  test('没有对应回合时返回 undefined，不是抛错', () => {
    const store = freshStore()
    assert.equal(store.findByTurnId('不存在'), undefined)
  })
})

describe('FavoriteStore.setTitle', () => {
  test('改已存在的标题返回 true，并只改目标那条', () => {
    const store = freshStore()
    store.add(record({ id: 'p', turnId: 'tp', title: '旧标题' }))
    store.add(record({ id: 'q', turnId: 'tq', title: '别动我' }))

    assert.equal(store.setTitle('p', '新标题'), true)
    const byId = new Map(store.list().map((item) => [item.id, item]))
    assert.equal(byId.get('p')?.title, '新标题')
    assert.equal(byId.get('q')?.title, '别动我')
  })

  test('改不存在的 id 返回 false，且列表不变', () => {
    const store = freshStore()
    store.add(record({ id: 'only', turnId: 'to' }))
    const before = store.list().length
    assert.equal(store.setTitle('不存在', '随便'), false)
    assert.equal(store.list().length, before)
  })
})

describe('FavoriteStore.remove 与 clear', () => {
  test('remove 只删指定那条', () => {
    const store = freshStore()
    store.add(record({ id: 'r1', turnId: 't1' }))
    store.add(record({ id: 'r2', turnId: 't2' }))

    assert.equal(store.remove('r1'), true)
    const ids = store.list().map((item) => item.id)
    assert.deepEqual(ids, ['r2'])
  })

  test('remove 不存在的 id 返回 true 但列表不变（不是错误）', () => {
    const store = freshStore()
    store.add(record({ id: 'kept', turnId: 'tk' }))
    assert.equal(store.remove('不存在'), true)
    assert.equal(store.list().length, 1)
  })

  test('clear 清空全部并落盘', () => {
    const caseDir = mkdtempSync(join(dir, 'clear-'))
    const store = new FavoriteStore(caseDir)
    store.add(record({ id: 'c1', turnId: 'tc1' }))
    store.add(record({ id: 'c2', turnId: 'tc2' }))

    assert.equal(store.clear(), true)
    assert.equal(store.list().length, 0)

    const reopened = new FavoriteStore(caseDir)
    assert.equal(reopened.list().length, 0, '清空后重新打开也应该是空的')
  })
})
